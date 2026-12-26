import { Injectable } from '@angular/core';
import {
  ConvertSaveRequest,
  ConvertSaveResponse,
  GTASAMAP_URL,
  SaveSourceInspection
} from './save-converter.model';

@Injectable({ providedIn: 'root' })
export class SaveConverterService {
  get isDesktopSupported(): boolean {
    return typeof window !== 'undefined' && Boolean(window.saveConverterDesktop);
  }

  getPathForDroppedFile(file: File): string {
    return window.saveConverterDesktop?.getPathForFile(file) ?? '';
  }

  async pickSaveFile(): Promise<string | null> {
    if (!window.saveConverterDesktop) {
      return null;
    }
    return window.saveConverterDesktop.pickSaveFile();
  }

  async inspectFile(filePath: string): Promise<SaveSourceInspection> {
    if (!window.saveConverterDesktop) {
      return {
        ok: false,
        error:
          'A gravação automática na mesma pasta do save está disponível apenas no aplicativo desktop Windows (.exe).',
        sourcePath: filePath,
        sourceDir: '',
        sourceFileName: filePath,
        sourceKind: 'standalone-b',
        slots: []
      };
    }
    return window.saveConverterDesktop.inspectFile(filePath);
  }

  async convertSaves(request: ConvertSaveRequest): Promise<ConvertSaveResponse> {
    if (!window.saveConverterDesktop) {
      return {
        ok: false,
        sourceDir: '',
        results: [],
        error: 'Recurso disponível apenas no aplicativo desktop Windows (.exe).'
      };
    }
    return window.saveConverterDesktop.convertSaves(request);
  }

  async showItemInFolder(targetPath: string): Promise<boolean> {
    if (!window.saveConverterDesktop) {
      return false;
    }
    return window.saveConverterDesktop.showItemInFolder(targetPath);
  }

  async openJeanRopkeMap(url: string = GTASAMAP_URL): Promise<void> {
    const targetUrl = url || GTASAMAP_URL;
    if (window.saveConverterDesktop?.openJeanRopkeMap) {
      await window.saveConverterDesktop.openJeanRopkeMap(targetUrl);
      return;
    }
    if (window.saveConverterDesktop && targetUrl === GTASAMAP_URL) {
      await window.saveConverterDesktop.openGtaSaMap();
      return;
    }
    window.open(targetUrl, '_blank', 'noopener,noreferrer');
  }

  async openGtaSaMap(): Promise<void> {
    await this.openJeanRopkeMap(GTASAMAP_URL);
  }
}
