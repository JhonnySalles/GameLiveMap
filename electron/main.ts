import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import { spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { Worker } from 'worker_threads';
import { MapViewManager } from './map-view';

let mainWindow: BrowserWindow | null = null;
let mapViewManager: MapViewManager | null = null;
let emulatorWorker: Worker | null = null;

const isDev = process.argv.includes('--dev');
const pendingWorkerCalls = new Map<string, (value: unknown) => void>();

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
    if (msg.type === 'rpc:reply' && msg.requestId) {
      const resolver = pendingWorkerCalls.get(msg.requestId);
      if (resolver) {
        pendingWorkerCalls.delete(msg.requestId);
        resolver(msg.payload);
      }
      return;
    }

    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('worker:event', msg);
    }
  });

  emulatorWorker.on('error', (err) => {
    console.error('[EmulatorWorker] Error:', err);
  });
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 880,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#0b0f17',
    title: 'GameLiveMap',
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

  if (isDev) {
    void mainWindow.loadURL('http://localhost:4200');
  } else {
    const indexPath = path.join(__dirname, '..', 'dist', 'gamelivemap', 'browser', 'index.html');
    void mainWindow.loadFile(indexPath);
  }

  mainWindow.on('closed', () => {
    mapViewManager?.destroy();
    mapViewManager = null;
    mainWindow = null;
  });
}

function getProfilesPath(): string {
  return path.join(app.getPath('userData'), 'profiles-history.json');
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

ipcMain.handle('map:open-external', async (_event, url: string) => {
  await shell.openExternal(url);
  return true;
});

ipcMain.handle('map:load-view', (_event, url: string) => mapViewManager?.loadUrl(url) ?? false);
ipcMain.handle('map:set-drawer-width', (_event, widthPx: number) => {
  mapViewManager?.setDrawerWidth(widthPx);
});
ipcMain.handle('map:center-player', () => mapViewManager?.centerOnPlayer() ?? false);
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
    }
  ) => {
    mapViewManager?.updateMarker({
      mapX: payload.mapX,
      mapY: payload.mapY,
      angle: payload.angle,
      iconDataUrl: resolveIconDataUrl(payload.iconFileName),
      anchorBottom: payload.anchorBottom
    });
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
  (_event, payload: { iconFileName: string; anchorBottom?: boolean }) => {
    const iconDataUrl = resolveIconDataUrl(payload.iconFileName) ?? '';
    return mapViewManager?.plotTestMarker({ iconDataUrl, anchorBottom: payload.anchorBottom }) ?? false;
  }
);

ipcMain.on('glm:marker-dragged', (_event, pos: { mapX: number; mapY: number }) => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('map:marker-dragged', pos);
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

ipcMain.handle('emulator:launch-exe', (_event, exePath: string) => {
  try {
    const child = spawn(exePath, [], { detached: true, stdio: 'ignore' });
    child.unref();
    return { ok: true };
  } catch (err) {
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

ipcMain.handle('emulator:connect', (_event, params) => callWorker('connect', params));
ipcMain.handle('emulator:disconnect', () => callWorker('disconnect'));
ipcMain.handle('emulator:start-polling', (_event, config) => callWorker('start-polling', config));
ipcMain.handle('emulator:stop-polling', () => callWorker('stop-polling'));
ipcMain.handle('emulator:run-scan', (_event, params) => callWorker('run-scan', params));
ipcMain.handle('emulator:reset-scan', () => callWorker('reset-scan'));

ipcMain.handle('storage:save-profiles', (_event, profiles: unknown[]) => {
  fs.writeFileSync(getProfilesPath(), JSON.stringify(profiles, null, 2), 'utf8');
});

ipcMain.handle('storage:load-profiles', () => {
  const filePath = getProfilesPath();
  if (!fs.existsSync(filePath)) {
    return [];
  }
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return [];
  }
});

app.whenReady().then(() => {
  startEmulatorWorker();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (emulatorWorker) {
    void emulatorWorker.terminate();
    emulatorWorker = null;
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
