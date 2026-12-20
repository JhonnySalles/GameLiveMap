import { BrowserWindow, dialog, ipcMain, shell } from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import { captureMainException, logInfo, logWarn } from '../logging/logger';
import {
  classifyGtasaSave,
  convertPs2SaveToPcV10,
  inferSlotFromFileName
} from './gtasa-save.converter';
import {
  isPs2MemoryCardBuffer,
  parsePs2MemoryCard
} from './ps2-memory-card.parser';
import {
  ConversionResultItem,
  ConvertSaveRequest,
  ConvertSaveResponse,
  GTASAMAP_URL,
  InspectedSaveSlot,
  SaveSourceInspection
} from './save-converter.types';

export interface SaveConverterManagerOptions {
  isDev: boolean;
  getMainWindow: () => BrowserWindow | null;
  resolveAppIconPath: () => string | undefined;
  openMapUrlInMain?: (url: string) => void;
}

function resolveAvailableOutputPath(
  sourceDir: string,
  targetFileName: string,
  sourcePath: string,
  overwriteExisting: boolean
): { outputPath: string; outputFileName: string; overwritten: boolean; usedSuffix: boolean } {
  const directPath = path.join(sourceDir, targetFileName);
  const directExists = fs.existsSync(directPath);
  const sameAsSource =
    path.resolve(directPath).toLowerCase() === path.resolve(sourcePath).toLowerCase();

  if (!directExists || overwriteExisting) {
    return {
      outputPath: directPath,
      outputFileName: targetFileName,
      overwritten: directExists && overwriteExisting,
      usedSuffix: false
    };
  }

  // Evita sobrescrever arquivo existente (ou o próprio .b original) quando sobrescrita está desativada
  const ext = path.extname(targetFileName);
  const base = path.basename(targetFileName, ext);
  const suffixedName = `${base}_pc${ext}`;
  let candidatePath = path.join(sourceDir, suffixedName);
  let candidateName = suffixedName;

  if (
    fs.existsSync(candidatePath) &&
    path.resolve(candidatePath).toLowerCase() === path.resolve(sourcePath).toLowerCase()
  ) {
    candidateName = `${base}_pc_converted${ext}`;
    candidatePath = path.join(sourceDir, candidateName);
  } else if (fs.existsSync(candidatePath)) {
    let counter = 2;
    while (fs.existsSync(path.join(sourceDir, `${base}_pc_${counter}${ext}`))) {
      counter++;
    }
    candidateName = `${base}_pc_${counter}${ext}`;
    candidatePath = path.join(sourceDir, candidateName);
  }

  return {
    outputPath: candidatePath,
    outputFileName: candidateName,
    overwritten: false,
    usedSuffix: sameAsSource || directExists
  };
}

export class SaveConverterManager {
  private converterWindow: BrowserWindow | null = null;
  private ipcRegistered = false;

  constructor(private readonly options: SaveConverterManagerOptions) {}

  registerIpc(): void {
    if (this.ipcRegistered) {
      return;
    }
    this.ipcRegistered = true;

    ipcMain.handle('save-converter:open-window', () => {
      this.openWindow();
      return true;
    });

    ipcMain.handle('save-converter:pick-file', async () => {
      const targetWindow = this.converterWindow ?? this.options.getMainWindow();
      const dialogOptions = {
        title: 'Selecionar Save GTA San Andreas (.ps2 ou .b)',
        filters: [
          { name: 'Saves PS2 / Memory Card', extensions: ['ps2', 'b'] },
          { name: 'Memory Card PS2 (.ps2)', extensions: ['ps2'] },
          { name: 'Arquivo de Save (.b)', extensions: ['b'] },
          { name: 'Todos os arquivos', extensions: ['*'] }
        ],
        properties: ['openFile' as const]
      };
      const result = targetWindow
        ? await dialog.showOpenDialog(targetWindow, dialogOptions)
        : await dialog.showOpenDialog(dialogOptions);
      if (result.canceled || result.filePaths.length === 0) {
        return null;
      }
      return result.filePaths[0];
    });

    ipcMain.handle('save-converter:inspect-file', (_event, filePath: string) => {
      return this.inspectFile(filePath);
    });

    ipcMain.handle('save-converter:convert', (_event, request: ConvertSaveRequest) => {
      return this.convertSaves(request);
    });

    ipcMain.handle('save-converter:show-in-folder', (_event, targetPath: string) => {
      if (!targetPath || !fs.existsSync(targetPath)) {
        return false;
      }
      shell.showItemInFolder(targetPath);
      return true;
    });

    ipcMain.handle('save-converter:open-gtasamap', () => {
      const mainWin = this.options.getMainWindow();
      if (this.options.openMapUrlInMain) {
        this.options.openMapUrlInMain(GTASAMAP_URL);
      } else if (mainWin && !mainWin.isDestroyed()) {
        mainWin.webContents.send('save-converter:request-open-map', GTASAMAP_URL);
      }
      if (mainWin && !mainWin.isDestroyed()) {
        if (mainWin.isMinimized()) {
          mainWin.restore();
        }
        mainWin.show();
        mainWin.focus();
      }
      return true;
    });
  }

  openWindow(): void {
    if (this.converterWindow && !this.converterWindow.isDestroyed()) {
      if (this.converterWindow.isMinimized()) {
        this.converterWindow.restore();
      }
      this.converterWindow.show();
      this.converterWindow.focus();
      return;
    }

    const iconPath = this.options.resolveAppIconPath();
    this.converterWindow = new BrowserWindow({
      width: 780,
      height: 690,
      minWidth: 640,
      minHeight: 540,
      backgroundColor: '#0b0f17',
      title: 'GameLiveMap — Conversor de Save PS2 → PC (GTA San Andreas)',
      icon: iconPath,
      autoHideMenuBar: true,
      webPreferences: {
        preload: path.join(__dirname, 'save-converter.preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false
      }
    });

    this.converterWindow.webContents.setWindowOpenHandler(({ url }) => {
      void shell.openExternal(url);
      return { action: 'deny' };
    });

    this.converterWindow.webContents.on('will-navigate', (event, navUrl) => {
      if (navUrl.startsWith('file://') && /\.(ps2|b)$/i.test(navUrl)) {
        event.preventDefault();
      }
    });

    if (this.options.isDev) {
      void this.converterWindow.loadURL('http://localhost:4200/#/save-converter');
    } else {
      const indexPath = path.join(__dirname, '..', '..', 'dist', 'gamelivemap', 'browser', 'index.html');
      void this.converterWindow.loadFile(indexPath, { hash: 'save-converter' });
    }

    this.converterWindow.on('closed', () => {
      this.converterWindow = null;
    });

    logInfo('SaveConverter', 'Janela de conversao de saves aberta');
  }

  closeWindow(): void {
    if (this.converterWindow && !this.converterWindow.isDestroyed()) {
      this.converterWindow.close();
      this.converterWindow = null;
    }
  }

  private inspectFile(filePath: string): SaveSourceInspection {
    if (!filePath || typeof filePath !== 'string') {
      return {
        ok: false,
        error: 'Caminho de arquivo não informado.',
        sourcePath: '',
        sourceDir: '',
        sourceFileName: '',
        sourceKind: 'standalone-b',
        slots: []
      };
    }

    const resolvedPath = path.resolve(filePath);
    const sourceDir = path.dirname(resolvedPath);
    const sourceFileName = path.basename(resolvedPath);

    if (!fs.existsSync(resolvedPath)) {
      return {
        ok: false,
        error: `Arquivo não encontrado: ${resolvedPath}`,
        sourcePath: resolvedPath,
        sourceDir,
        sourceFileName,
        sourceKind: 'standalone-b',
        slots: []
      };
    }

    try {
      const rawBuffer = fs.readFileSync(resolvedPath);
      const ext = path.extname(resolvedPath).toLowerCase();

      if (ext === '.ps2' || isPs2MemoryCardBuffer(rawBuffer)) {
        const parsed = parsePs2MemoryCard(rawBuffer);
        const slots: InspectedSaveSlot[] = parsed.saves.map((entry) => {
          const classification = classifyGtasaSave(entry.data);
          const targetPath = path.join(sourceDir, entry.targetFileName);
          return {
            id: entry.id,
            slot: entry.slot,
            folderName: entry.folderName,
            region: entry.region,
            originalName: entry.originalName,
            targetFileName: entry.targetFileName,
            sizeBytes: entry.sizeBytes,
            versionIdHex: classification.versionIdHex,
            status: classification.status,
            statusMessage: classification.message,
            canConvert: classification.canConvert,
            selectedByDefault: classification.status === 'ready-ps2-ntscu',
            targetExists: fs.existsSync(targetPath),
            sameAsSource: false
          };
        });

        return {
          ok: true,
          sourcePath: resolvedPath,
          sourceDir,
          sourceFileName,
          sourceKind: 'ps2-mc',
          memoryCardInfo: parsed.header,
          slots
        };
      }

      // Arquivo .b avulso
      const classification = classifyGtasaSave(rawBuffer);
      const inferredSlot = inferSlotFromFileName(sourceFileName);
      const targetFileName = inferredSlot ? `GTASAsf${inferredSlot}.b` : `GTASAsf1.b`;
      const targetPath = path.join(sourceDir, targetFileName);
      const sameAsSource =
        path.resolve(targetPath).toLowerCase() === resolvedPath.toLowerCase();

      return {
        ok: true,
        sourcePath: resolvedPath,
        sourceDir,
        sourceFileName,
        sourceKind: 'standalone-b',
        slots: [
          {
            id: 'standalone',
            slot: inferredSlot ?? 1,
            folderName: '(arquivo avulso)',
            region: classification.status === 'ready-ps2-ntscu' ? 'NTSC-U' : 'UNKNOWN',
            originalName: sourceFileName,
            targetFileName,
            sizeBytes: rawBuffer.length,
            versionIdHex: classification.versionIdHex,
            status: classification.status,
            statusMessage: classification.message,
            canConvert: classification.canConvert,
            selectedByDefault: classification.canConvert,
            targetExists: fs.existsSync(targetPath),
            sameAsSource
          }
        ]
      };
    } catch (err) {
      logWarn('SaveConverter', 'Falha ao inspecionar arquivo de save', {
        filePath: resolvedPath,
        error: err instanceof Error ? err.message : String(err)
      });
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        sourcePath: resolvedPath,
        sourceDir,
        sourceFileName,
        sourceKind: path.extname(resolvedPath).toLowerCase() === '.ps2' ? 'ps2-mc' : 'standalone-b',
        slots: []
      };
    }
  }

  private convertSaves(request: ConvertSaveRequest): ConvertSaveResponse {
    const resolvedPath = path.resolve(request.sourcePath || '');
    const sourceDir = path.dirname(resolvedPath);

    if (!resolvedPath || !fs.existsSync(resolvedPath)) {
      return {
        ok: false,
        sourceDir,
        results: [],
        error: 'Arquivo de origem não encontrado.'
      };
    }

    try {
      const rawBuffer = fs.readFileSync(resolvedPath);
      const isMemoryCard =
        path.extname(resolvedPath).toLowerCase() === '.ps2' || isPs2MemoryCardBuffer(rawBuffer);
      const results: ConversionResultItem[] = [];

      if (isMemoryCard) {
        const parsed = parsePs2MemoryCard(rawBuffer);
        const selectedSet = new Set(request.selectedSlotIds);
        const toConvert = parsed.saves.filter((s) => selectedSet.has(s.id));

        if (toConvert.length === 0) {
          return {
            ok: false,
            sourceDir,
            results: [],
            error: 'Nenhum slot selecionado para conversão.'
          };
        }

        for (const entry of toConvert) {
          try {
            const converted = convertPs2SaveToPcV10(entry.data);
            const target = resolveAvailableOutputPath(
              sourceDir,
              entry.targetFileName,
              resolvedPath,
              request.overwriteExisting
            );
            fs.writeFileSync(target.outputPath, converted.output);
            results.push({
              id: entry.id,
              slot: entry.slot,
              originalName: entry.originalName,
              outputFileName: target.outputFileName,
              outputPath: target.outputPath,
              ok: true,
              alreadyPcFormat: converted.alreadyPcFormat,
              overwritten: target.overwritten,
              usedSuffix: target.usedSuffix,
              validation: converted.validation,
              message: converted.alreadyPcFormat
                ? 'Save já estava no formato PC v1.0 e foi salvo validado.'
                : 'Convertido para PC v1.0 e validado com sucesso.'
            });
          } catch (err) {
            results.push({
              id: entry.id,
              slot: entry.slot,
              originalName: entry.originalName,
              outputFileName: entry.targetFileName,
              outputPath: path.join(sourceDir, entry.targetFileName),
              ok: false,
              alreadyPcFormat: false,
              overwritten: false,
              usedSuffix: false,
              message: 'Falha ao converter este slot.',
              error: err instanceof Error ? err.message : String(err)
            });
          }
        }
      } else {
        const slotNumber =
          request.overrideSlotForStandalone &&
          request.overrideSlotForStandalone >= 1 &&
          request.overrideSlotForStandalone <= 8
            ? request.overrideSlotForStandalone
            : (inferSlotFromFileName(path.basename(resolvedPath)) ?? 1);
        const targetFileName = `GTASAsf${slotNumber}.b`;

        try {
          const converted = convertPs2SaveToPcV10(rawBuffer);
          const target = resolveAvailableOutputPath(
            sourceDir,
            targetFileName,
            resolvedPath,
            request.overwriteExisting
          );
          fs.writeFileSync(target.outputPath, converted.output);
          results.push({
            id: 'standalone',
            slot: slotNumber,
            originalName: path.basename(resolvedPath),
            outputFileName: target.outputFileName,
            outputPath: target.outputPath,
            ok: true,
            alreadyPcFormat: converted.alreadyPcFormat,
            overwritten: target.overwritten,
            usedSuffix: target.usedSuffix,
            validation: converted.validation,
            message: converted.alreadyPcFormat
              ? 'Arquivo já estava no formato PC v1.0 válido.'
              : 'Convertido para PC v1.0 e validado com sucesso.'
          });
        } catch (err) {
          results.push({
            id: 'standalone',
            slot: slotNumber,
            originalName: path.basename(resolvedPath),
            outputFileName: targetFileName,
            outputPath: path.join(sourceDir, targetFileName),
            ok: false,
            alreadyPcFormat: false,
            overwritten: false,
            usedSuffix: false,
            message: 'Falha ao converter o arquivo .b.',
            error: err instanceof Error ? err.message : String(err)
          });
        }
      }

      const anyOk = results.some((r) => r.ok);
      logInfo('SaveConverter', 'Conversao de saves finalizada', {
        sourcePath: resolvedPath,
        total: results.length,
        succeeded: results.filter((r) => r.ok).length
      });

      return {
        ok: anyOk,
        sourceDir,
        results
      };
    } catch (err) {
      captureMainException(err, 'SaveConverter:convert', { sourcePath: resolvedPath });
      return {
        ok: false,
        sourceDir,
        results: [],
        error: err instanceof Error ? err.message : String(err)
      };
    }
  }
}

