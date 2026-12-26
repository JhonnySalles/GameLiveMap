import { contextBridge, ipcRenderer, webUtils } from 'electron';

contextBridge.exposeInMainWorld('saveConverterDesktop', {
  pickSaveFile: () => ipcRenderer.invoke('save-converter:pick-file'),
  inspectFile: (filePath: string) => ipcRenderer.invoke('save-converter:inspect-file', filePath),
  convertSaves: (payload: {
    sourcePath: string;
    selectedSlotIds: string[];
    overwriteExisting: boolean;
    overrideSlotForStandalone?: number;
  }) => ipcRenderer.invoke('save-converter:convert', payload),
  showItemInFolder: (targetPath: string) =>
    ipcRenderer.invoke('save-converter:show-in-folder', targetPath),
  openJeanRopkeMap: (url?: string) => ipcRenderer.invoke('save-converter:open-map', url),
  openGtaSaMap: () => ipcRenderer.invoke('save-converter:open-gtasamap'),
  getPathForFile: (file: File) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  }
});
