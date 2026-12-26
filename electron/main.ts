import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, shell, Tray } from 'electron';
import { execFile, spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { Worker } from 'worker_threads';
import {
  ExternalLogPayload,
  captureMainException,
  getLogsDirectoryPath,
  getPublicTelemetryConfig,
  handleExternalLog,
  initMainObservability,
  logInfo,
  logWarn
} from './logging/logger';
import { MapViewManager } from './map-view';
import { SaveConverterManager } from './save-converter/save-converter.manager';

let mainWindow: BrowserWindow | null = null;
let mapViewManager: MapViewManager | null = null;
let saveConverterManager: SaveConverterManager | null = null;
let emulatorWorker: Worker | null = null;
let systemTray: Tray | null = null;
let workerShuttingDown = false;
let trayStatusLabel = 'Emulador desconectado';

const isDev = process.argv.includes('--dev');
if (process.platform === 'win32') {
  app.setAppUserModelId('com.gamelivemap.app');
}
initMainObservability(isDev);
const pendingWorkerCalls = new Map<string, (value: unknown) => void>();

function resolveAppIconPath(): string | undefined {
  const candidates = [
    path.join(__dirname, '..', 'dist', 'gamelivemap', 'browser', 'assets', 'app-icon.ico'),
    path.join(__dirname, '..', 'public', 'assets', 'app-icon.ico'),
    path.join(__dirname, '..', 'build', 'icon.ico'),
    path.join(__dirname, '..', 'dist', 'gamelivemap', 'browser', 'assets', 'app-icon.png'),
    path.join(__dirname, '..', 'public', 'assets', 'app-icon.png')
  ];
  for (const filePath of candidates) {
    if (fs.existsSync(filePath)) {
      return filePath;
    }
  }
  return undefined;
}

function callWorker(action: string, payload?: unknown): Promise<unknown> {
  return new Promise((resolve) => {
    if (!emulatorWorker) {
      resolve(null);
      return;
    }
    const requestId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    pendingWorkerCalls.set(requestId, resolve);
    emulatorWorker.postMessage({ requestId, action, payload });
  });
}

function startEmulatorWorker(): void {
  const workerPath = path.join(__dirname, 'workers', 'emulator.worker.js');
  emulatorWorker = new Worker(workerPath);

  emulatorWorker.on('message', (msg: { type: string; payload?: unknown; requestId?: string }) => {
    if (msg.type === 'worker:log' && msg.payload) {
      const logPayload = msg.payload as ExternalLogPayload;
      handleExternalLog({
        ...logPayload,
        forwardToSentry: logPayload.level === 'error'
      });
      return;
    }

    if (msg.type === 'rpc:reply' && msg.requestId) {
      const resolver = pendingWorkerCalls.get(msg.requestId);
      if (resolver) {
        pendingWorkerCalls.delete(msg.requestId);
        resolver(msg.payload);
      }
      return;
    }

    if (msg.type === 'emulator:status' && msg.payload && typeof msg.payload === 'object') {
      const st = msg.payload as { connected?: boolean; emulator?: string; gameId?: string };
      if (st.connected) {
        const emu = (st.emulator || '').toUpperCase();
        trayStatusLabel = `Conectado (${[emu, st.gameId].filter(Boolean).join(' • ') || 'Ativo'})`;
      } else {
        trayStatusLabel = 'Emulador desconectado';
      }
      refreshTrayMenu();
    }

    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('worker:event', msg);
    }
  });

  emulatorWorker.on('error', (err) => {
    captureMainException(err, 'EmulatorWorker');
  });

  emulatorWorker.on('exit', (code) => {
    if (!workerShuttingDown && code !== 0) {
      logWarn('EmulatorWorker', `Worker encerrou inesperadamente com codigo ${code}`);
    }
  });
}

function showAndFocusMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  if (!mainWindow.isVisible()) {
    mainWindow.show();
  }
  mainWindow.focus();
  mapViewManager?.updateBounds();
  refreshTrayMenu();
}

function hideMainWindowToTray(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    return;
  }
  mainWindow.hide();
  refreshTrayMenu();
}

function destroySystemTray(): void {
  if (systemTray) {
    systemTray.destroy();
    systemTray = null;
  }
}

function quitApplication(): void {
  workerShuttingDown = true;
  destroySystemTray();
  app.quit();
}

function refreshTrayMenu(): void {
  if (!systemTray) {
    return;
  }
  const isVisible = Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible());
  const contextMenu = Menu.buildFromTemplate([
    {
      label: `GameLiveMap • ${trayStatusLabel}`,
      enabled: false
    },
    { type: 'separator' },
    {
      label: 'Mostrar GameLiveMap',
      enabled: !isVisible || Boolean(mainWindow?.isMinimized()),
      click: () => showAndFocusMainWindow()
    },
    {
      label: 'Ocultar na Bandeja',
      enabled: isVisible,
      click: () => hideMainWindowToTray()
    },
    { type: 'separator' },
    {
      label: 'Abrir Pasta de Presets (.json)',
      click: () => {
        void shell.openPath(getUserPresetsDir());
      }
    },
    {
      label: 'Abrir Pasta de Logs',
      click: () => {
        const dir = getLogsDirectoryPath();
        if (dir) {
          void shell.openPath(dir);
        }
      }
    },
    { type: 'separator' },
    {
      label: 'Sair',
      click: () => quitApplication()
    }
  ]);
  systemTray.setToolTip(`GameLiveMap — ${trayStatusLabel}`);
  systemTray.setContextMenu(contextMenu);
}

function createSystemTray(): void {
  if (systemTray) {
    return;
  }
  const iconPath = resolveAppIconPath();
  if (!iconPath) {
    logWarn('Tray', 'Arquivo de icone nao encontrado para inicializar a bandeja do sistema');
    return;
  }
  try {
    let trayIcon = nativeImage.createFromPath(iconPath);
    if (!iconPath.toLowerCase().endsWith('.ico') && !trayIcon.isEmpty()) {
      trayIcon = trayIcon.resize({ width: 16, height: 16, quality: 'best' });
    }
    systemTray = new Tray(trayIcon);
    systemTray.on('click', () => showAndFocusMainWindow());
    systemTray.on('double-click', () => showAndFocusMainWindow());
    refreshTrayMenu();
    logInfo('Tray', 'Icone na bandeja do sistema inicializado', { iconPath });
  } catch (err) {
    captureMainException(err, 'Tray:init', { iconPath });
  }
}

function createWindow(): void {
  const iconPath = resolveAppIconPath();
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 880,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#0b0f17',
    title: 'GameLiveMap',
    icon: iconPath,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  mapViewManager = new MapViewManager(mainWindow);

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });

  // Evita que soltar um arquivo .json na janela navegue o Electron para file://...
  mainWindow.webContents.on('will-navigate', (event, navUrl) => {
    if (navUrl.startsWith('file://') && navUrl.toLowerCase().endsWith('.json')) {
      event.preventDefault();
    }
  });

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    captureMainException(
      new Error(`MainWindow render-process-gone: ${details.reason}`),
      'MainWindow',
      { reason: details.reason, exitCode: details.exitCode }
    );
  });

  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    if (errorCode !== -3) {
      logWarn('MainWindow', 'Falha ao carregar interface principal', {
        errorCode,
        errorDescription,
        validatedURL
      });
    }
  });

  if (isDev) {
    void mainWindow.loadURL('http://localhost:4200');
  } else {
    const indexPath = path.join(__dirname, '..', 'dist', 'gamelivemap', 'browser', 'index.html');
    void mainWindow.loadFile(indexPath);
  }

  mainWindow.on('show', () => refreshTrayMenu());
  mainWindow.on('hide', () => refreshTrayMenu());
  mainWindow.on('minimize', () => refreshTrayMenu());
  mainWindow.on('restore', () => refreshTrayMenu());

  mainWindow.on('closed', () => {
    saveConverterManager?.closeWindow();
    mapViewManager?.destroy();
    mapViewManager = null;
    mainWindow = null;
    refreshTrayMenu();
  });
}

function getProfilesPath(): string {
  return path.join(app.getPath('userData'), 'profiles-history.json');
}

function getUserPresetsDir(): string {
  const dir = path.join(app.getPath('userData'), 'game-presets');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

function getBuiltinPresetsDirs(): string[] {
  return [
    path.join(__dirname, '..', 'dist', 'gamelivemap', 'browser', 'assets', 'game-presets'),
    path.join(__dirname, '..', 'public', 'assets', 'game-presets')
  ];
}

function readPresetsFromDir(dirPath: string, source: 'builtin' | 'user'): Record<string, unknown>[] {
  if (!fs.existsSync(dirPath)) {
    return [];
  }
  const out: Record<string, unknown>[] = [];
  for (const entry of fs.readdirSync(dirPath)) {
    if (!entry.toLowerCase().endsWith('.json')) {
      continue;
    }
    const fullPath = path.join(dirPath, entry);
    try {
      const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
      if (parsed && typeof parsed === 'object' && typeof parsed.title === 'string' && parsed.memoryConfig) {
        out.push({
          ...parsed,
          id: String(parsed.id || path.basename(entry, '.json')),
          source,
          fileName: entry
        });
      }
    } catch (err) {
      logWarn('Presets', `JSON invalido ignorado na pasta de presets: ${entry}`, {
        error: err instanceof Error ? err.message : String(err)
      });
    }
  }
  return out;
}

function resolveIconDataUrl(iconFileName?: string): string | undefined {
  const safeName = path.basename(iconFileName || 'arrow-cyan.png');
  const candidates = [
    path.join(__dirname, '..', 'dist', 'gamelivemap', 'browser', 'assets', 'player-icons', safeName),
    path.join(__dirname, '..', 'public', 'assets', 'player-icons', safeName)
  ];
  for (const filePath of candidates) {
    if (fs.existsSync(filePath)) {
      const b64 = fs.readFileSync(filePath).toString('base64');
      return `data:image/png;base64,${b64}`;
    }
  }
  return undefined;
}

ipcMain.handle('app:get-info', () => ({
  runtime: 'electron',
  version: app.getVersion(),
  electron: process.versions.electron,
  node: process.versions.node,
  workerActive: emulatorWorker !== null
}));

ipcMain.handle('telemetry:get-config', () => getPublicTelemetryConfig());

ipcMain.handle('logs:write', (_event, payload: ExternalLogPayload) => {
  handleExternalLog(payload);
  return true;
});

ipcMain.handle('logs:open-folder', async () => {
  const dir = getLogsDirectoryPath();
  if (dir) {
    await shell.openPath(dir);
  }
  return dir;
});

ipcMain.handle('map:open-external', async (_event, url: string) => {
  await shell.openExternal(url);
  return true;
});

ipcMain.handle('map:load-view', (_event, url: string) => mapViewManager?.loadUrl(url) ?? false);
ipcMain.handle('map:set-visible', (_event, visible: boolean) => {
  mapViewManager?.setVisible(visible);
});
ipcMain.handle('map:get-engine-info', () => mapViewManager?.getEngineInfo() ?? { detected: false, engine: 'none' });
ipcMain.handle('map:open-devtools', () => mapViewManager?.openMapDevTools() ?? false);
ipcMain.handle('map:show-toast', (_event, message: string, borderColor?: string) => {
  return mapViewManager?.showToast(message, borderColor) ?? false;
});
ipcMain.handle(
  'map:set-proximity-banner',
  (
    _event,
    payload: {
      visible: boolean;
      id?: string;
      label?: string;
      distancePx?: number;
      distanceMap?: number;
      extraCount?: number;
      borderColor?: string | null;
    }
  ) => {
    return mapViewManager?.setProximityBanner(payload) ?? false;
  }
);
ipcMain.handle(
  'map:find-nearby-markers',
  (
    _event,
    payload: {
      mapX: number;
      mapY: number;
      radiusDistance: number;
      deltaMapX: number;
      deltaMapY: number;
      onlyActive: boolean;
    }
  ) => {
    return mapViewManager?.findNearbyMarkers(payload) ?? [];
  }
);
ipcMain.handle('map:prepare-bulk-unmark', () => {
  return mapViewManager?.prepareBulkUnmark() ?? { provider: 'unknown', toggledHideFound: false };
});
ipcMain.handle('map:get-marked-summary', (_event, onlyVisibleCategories: boolean) => {
  return (
    mapViewManager?.getMarkedLocationsSummary(Boolean(onlyVisibleCategories)) ?? {
      provider: 'unknown',
      total: 0,
      items: []
    }
  );
});
ipcMain.handle(
  'map:unmark-location',
  (
    _event,
    item: {
      provider: string;
      id: string;
      lat?: number;
      lng?: number;
      storageKey?: string;
      itemKey?: string;
    }
  ) => {
    return mapViewManager?.unmarkLocation(item) ?? { ok: false, error: 'Mapa indisponivel.' };
  }
);
ipcMain.handle(
  'map:finish-bulk-unmark',
  (_event, opts: { restoreHideFound?: boolean; changedCount?: number }) => {
    return mapViewManager?.finishBulkUnmark(opts ?? {}) ?? false;
  }
);
ipcMain.handle(
  'map:set-proximity-radius',
  (
    _event,
    payload: {
      visible: boolean;
      radiusDistance: number;
      deltaMapX: number;
      deltaMapY: number;
      activeColor?: string | null;
    }
  ) => {
    return mapViewManager?.setProximityRadius(payload) ?? false;
  }
);
ipcMain.handle('map:set-drawer-width', (_event, widthPx: number) => {
  mapViewManager?.setDrawerWidth(widthPx);
});
ipcMain.handle('map:center-player', () => mapViewManager?.centerOnPlayer() ?? false);
ipcMain.handle('map:set-keep-icon-visible', (_event, enabled: boolean) => {
  return mapViewManager?.setKeepIconVisible(Boolean(enabled)) ?? false;
});
ipcMain.handle(
  'map:update-marker',
  (
    _event,
    payload: {
      mapX: number;
      mapY: number;
      angle?: number;
      iconFileName?: string;
      anchorBottom?: boolean;
      radiusVisible?: boolean;
      radiusDistance?: number;
      deltaMapX?: number;
      deltaMapY?: number;
      radiusColor?: string;
      keepIconVisible?: boolean;
    }
  ) => {
    return mapViewManager?.updateMarker({
      mapX: payload.mapX,
      mapY: payload.mapY,
      angle: payload.angle,
      iconDataUrl: resolveIconDataUrl(payload.iconFileName),
      anchorBottom: payload.anchorBottom,
      radiusVisible: payload.radiusVisible,
      radiusDistance: payload.radiusDistance,
      deltaMapX: payload.deltaMapX,
      deltaMapY: payload.deltaMapY,
      radiusColor: payload.radiusColor,
      keepIconVisible: payload.keepIconVisible
    }) ?? false;
  }
);
ipcMain.handle(
  'map:set-icon',
  (_event, payload: { iconFileName: string; anchorBottom?: boolean }) => {
    const iconDataUrl = resolveIconDataUrl(payload.iconFileName);
    if (iconDataUrl) {
      mapViewManager?.setIcon({ iconDataUrl, anchorBottom: payload.anchorBottom });
    }
  }
);
ipcMain.handle(
  'map:plot-test-marker',
  (
    _event,
    payload: {
      iconFileName: string;
      anchorBottom?: boolean;
      radiusVisible?: boolean;
      radiusDistance?: number;
      deltaMapX?: number;
      deltaMapY?: number;
      keepIconVisible?: boolean;
    }
  ) => {
    const iconDataUrl = resolveIconDataUrl(payload.iconFileName) ?? '';
    return (
      mapViewManager?.plotTestMarker({
        iconDataUrl,
        anchorBottom: payload.anchorBottom,
        radiusVisible: payload.radiusVisible,
        radiusDistance: payload.radiusDistance,
        deltaMapX: payload.deltaMapX,
        deltaMapY: payload.deltaMapY,
        keepIconVisible: payload.keepIconVisible
      }) ?? false
    );
  }
);

ipcMain.on('glm:marker-dragged', (_event, pos: { mapX: number; mapY: number }) => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('map:marker-dragged', pos);
  }
});

ipcMain.on('glm:proximity-recheck', () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('map:proximity-recheck');
  }
});

ipcMain.handle('emulator:pick-exe', async () => {
  if (!mainWindow) {
    return null;
  }
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Selecionar Executável do Emulador',
    filters: [{ name: 'Executável Windows', extensions: ['exe'] }],
    properties: ['openFile']
  });
  return result.canceled ? null : result.filePaths[0] ?? null;
});

function runPowerShell(script: string, timeout = 4000): Promise<string> {
  return new Promise((resolve) => {
    const encoded = Buffer.from(
      `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ${script}`,
      'utf16le'
    ).toString('base64');

    execFile(
      'powershell.exe',
      ['-NoProfile', '-EncodedCommand', encoded],
      { encoding: 'utf8', timeout, maxBuffer: 2 * 1024 * 1024 },
      (err, stdout) => {
        resolve(err ? '' : stdout.trim());
      }
    );
  });
}

ipcMain.handle('emulator:list-open-windows', async () => {
  if (process.platform !== 'win32') {
    return [];
  }
  const stdout = await runPowerShell(
    'Get-Process | Where-Object { $_.MainWindowTitle -ne "" -or $_.ProcessName -match "pcsx2|retroarch" } | Select-Object Id, ProcessName, MainWindowTitle, Path | ConvertTo-Json -Compress'
  );
  if (!stdout) {
    return [];
  }
  try {
    const parsed = JSON.parse(stdout);
    const rows = Array.isArray(parsed) ? parsed : [parsed];
    return rows
      .map((r: { Id?: number; ProcessName?: string; MainWindowTitle?: string; Path?: string }) => {
        const processName = String(r.ProcessName ?? '');
        const rawTitle = String(r.MainWindowTitle ?? '').trim();
        const combined = `${processName} ${rawTitle}`.toLowerCase();
        let detectedEmulator: 'pcsx2' | 'retroarch' | undefined;
        if (combined.includes('pcsx2')) {
          detectedEmulator = 'pcsx2';
        } else if (combined.includes('retroarch')) {
          detectedEmulator = 'retroarch';
        }
        const windowTitle =
          rawTitle ||
          (detectedEmulator === 'pcsx2'
            ? `PCSX2 (${processName})`
            : detectedEmulator === 'retroarch'
              ? `RetroArch (${processName})`
              : processName);
        return {
          pid: Number(r.Id ?? 0),
          processName,
          windowTitle,
          executablePath: r.Path ? String(r.Path) : undefined,
          detectedEmulator
        };
      })
      .filter((item) => item.pid > 0 && item.windowTitle.length > 0)
      .sort((a, b) => {
        const aScore = a.detectedEmulator ? 0 : 1;
        const bScore = b.detectedEmulator ? 0 : 1;
        if (aScore !== bScore) {
          return aScore - bScore;
        }
        return a.windowTitle.localeCompare(b.windowTitle);
      });
  } catch {
    return [];
  }
});

ipcMain.handle('emulator:launch-exe', (_event, exePath: string) => {
  try {
    const child = spawn(exePath, [], { detached: true, stdio: 'ignore' });
    child.unref();
    return { ok: true };
  } catch (err) {
    captureMainException(err, 'Emulator:launchExe', { exePath });
    return { ok: false, error: err instanceof Error ? err.message : 'Falha ao iniciar executável.' };
  }
});

ipcMain.handle('emulator:check-config', (_event, exePath: string, emulator: string) => {
  if (emulator === 'retroarch') {
    const cfgPath = path.join(path.dirname(exePath), 'retroarch.cfg');
    if (fs.existsSync(cfgPath)) {
      const content = fs.readFileSync(cfgPath, 'utf8');
      if (!/network_cmd_enable\s*=\s*"true"/i.test(content)) {
        return {
          ok: false,
          warning: 'Aviso: retroarch.cfg encontrado, mas network_cmd_enable = "true" não está ativado.'
        };
      }
    }
  }
  return { ok: true };
});

ipcMain.handle(
  'emulator:connect',
  async (_event, params: { emulator: string; host: string; port: number }) => {
    const res = (await callWorker('connect', params)) as {
      connected?: boolean;
      memoryValid?: boolean;
      warning?: string;
    } | null;

    if (
      res &&
      !res.connected &&
      params.emulator === 'pcsx2' &&
      process.platform === 'win32'
    ) {
      const stdout = await runPowerShell(
        'Get-Process | Where-Object { $_.ProcessName -match "pcsx2" } | Select-Object -First 1 Id, ProcessName | ConvertTo-Json -Compress',
        3000
      );
      let runningPcsx2: { pid: number; name: string } | null = null;
      if (stdout) {
        try {
          const row = JSON.parse(stdout) as { Id?: number; ProcessName?: string };
          if (row.Id) {
            runningPcsx2 = { pid: row.Id, name: String(row.ProcessName ?? 'pcsx2') };
          }
        } catch {
          runningPcsx2 = null;
        }
      }

      if (runningPcsx2) {
        const detailedWarning =
          `Processo ${runningPcsx2.name} (PID ${runningPcsx2.pid}) está aberto, mas a porta TCP ${params.port} (PINE) não está escutando no Windows. ` +
          `Confirme se a opção "Enable PINE" (não apenas o Slot ${params.port}) está marcada em Configurações > Avançado e reinicie o PCSX2 / inicie o jogo.`;
        res.warning = detailedWarning;
        mainWindow?.webContents.send('worker:event', { type: 'emulator:status', payload: res });
      }
    }

    return res;
  }
);
ipcMain.handle('emulator:disconnect', () => callWorker('disconnect'));
ipcMain.handle('emulator:start-polling', (_event, config) => callWorker('start-polling', config));
ipcMain.handle('emulator:stop-polling', () => callWorker('stop-polling'));
ipcMain.handle('emulator:run-scan', (_event, params) => callWorker('run-scan', params));
ipcMain.handle('emulator:cancel-scan', () => callWorker('cancel-scan'));
ipcMain.handle('emulator:reset-scan', () => callWorker('reset-scan'));

ipcMain.handle('storage:save-profiles', (_event, profiles: unknown[]) => {
  try {
    fs.writeFileSync(getProfilesPath(), JSON.stringify(profiles, null, 2), 'utf8');
  } catch (err) {
    captureMainException(err, 'Storage:saveProfiles');
    throw err;
  }
});

ipcMain.handle('storage:load-profiles', () => {
  const filePath = getProfilesPath();
  if (!fs.existsSync(filePath)) {
    return [];
  }
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (err) {
    captureMainException(err, 'Storage:loadProfiles', { filePath });
    return [];
  }
});

ipcMain.handle('presets:list', () => {
  const byId = new Map<string, Record<string, unknown>>();
  for (const builtinDir of getBuiltinPresetsDirs()) {
    for (const preset of readPresetsFromDir(builtinDir, 'builtin')) {
      const id = String(preset['id']);
      if (!byId.has(id)) {
        byId.set(id, preset);
      }
    }
  }
  // Presets na pasta do usuário sobrescrevem builtin de mesmo id
  for (const preset of readPresetsFromDir(getUserPresetsDir(), 'user')) {
    byId.set(String(preset['id']), preset);
  }
  return [...byId.values()];
});

ipcMain.handle('presets:save', (_event, preset: Record<string, unknown>) => {
  if (!preset || typeof preset !== 'object' || typeof preset['title'] !== 'string') {
    return { ok: false, error: 'Preset JSON inválido.' };
  }
  const rawName = String(preset['gameId'] || preset['id'] || preset['title'] || `preset-${Date.now()}`);
  const safeBase = rawName.replace(/[^a-zA-Z0-9._-]/g, '_');
  const fileName = safeBase.toLowerCase().endsWith('.json') ? safeBase : `${safeBase}.json`;
  const targetPath = path.join(getUserPresetsDir(), fileName);
  const toWrite = { ...preset };
  delete toWrite['source'];
  delete toWrite['fileName'];
  fs.writeFileSync(targetPath, JSON.stringify(toWrite, null, 2), 'utf8');
  return { ok: true, fileName, folderPath: getUserPresetsDir() };
});

ipcMain.handle('presets:delete', (_event, fileName: string) => {
  const safe = path.basename(fileName || '');
  if (!safe.toLowerCase().endsWith('.json')) {
    return false;
  }
  const fullPath = path.join(getUserPresetsDir(), safe);
  if (fs.existsSync(fullPath)) {
    fs.unlinkSync(fullPath);
    return true;
  }
  return false;
});

ipcMain.handle('presets:open-folder', async () => {
  const dir = getUserPresetsDir();
  await shell.openPath(dir);
  return dir;
});

app.on('child-process-gone', (_event, details) => {
  if (details.reason !== 'clean-exit') {
    logWarn('ElectronProcess', 'Processo filho encerrado de forma anormal', {
      type: details.type,
      reason: details.reason,
      exitCode: details.exitCode,
      name: details.name
    });
  }
});

app.whenReady().then(() => {
  logInfo('Main', 'Aplicacao Electron pronta');
  getUserPresetsDir();
  startEmulatorWorker();
  saveConverterManager = new SaveConverterManager({
    isDev,
    getMainWindow: () => mainWindow,
    resolveAppIconPath
  });
  saveConverterManager.registerIpc();
  createWindow();
  createSystemTray();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('before-quit', () => {
  workerShuttingDown = true;
  destroySystemTray();
});

app.on('window-all-closed', () => {
  workerShuttingDown = true;
  destroySystemTray();
  if (emulatorWorker) {
    emulatorWorker.postMessage({ action: 'cancel-scan' });
    emulatorWorker.postMessage({ action: 'stop-polling' });
    emulatorWorker.postMessage({ action: 'disconnect' });
    const workerToStop = emulatorWorker;
    emulatorWorker = null;
    setTimeout(() => {
      void workerToStop.terminate();
    }, 150);
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
