import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('gameLiveMapDesktop', {
  getInfo: () => ipcRenderer.invoke('app:get-info'),
  getTelemetryConfig: () => ipcRenderer.invoke('telemetry:get-config'),
  writeLog: (payload: {
    level: 'error' | 'warn' | 'info' | 'verbose' | 'debug';
    scope: string;
    message: string;
    context?: Record<string, unknown>;
    stack?: string;
    forwardToSentry?: boolean;
  }) => ipcRenderer.invoke('logs:write', payload),
  openLogsFolder: () => ipcRenderer.invoke('logs:open-folder'),
  openExternalMap: (url: string) => ipcRenderer.invoke('map:open-external', url),
  loadMapView: (url: string) => ipcRenderer.invoke('map:load-view', url),
  setMapVisible: (visible: boolean) => ipcRenderer.invoke('map:set-visible', visible),
  getMapEngineInfo: () => ipcRenderer.invoke('map:get-engine-info'),
  openMapDevTools: () => ipcRenderer.invoke('map:open-devtools'),
  showMapToast: (message: string, borderColor?: string) => ipcRenderer.invoke('map:show-toast', message, borderColor),
  setMapProximityBanner: (payload: {
    visible: boolean;
    id?: string;
    label?: string;
    distancePx?: number;
    distanceMap?: number;
    extraCount?: number;
    borderColor?: string | null;
  }) => ipcRenderer.invoke('map:set-proximity-banner', payload),
  onMapProximityBannerDismissed: (cb: () => void) => {
    ipcRenderer.on('map:proximity-banner-dismissed', () => cb());
  },
  findNearbyMarkers: (payload: {
    mapX: number;
    mapY: number;
    radiusDistance: number;
    deltaMapX: number;
    deltaMapY: number;
    onlyActive: boolean;
  }) => ipcRenderer.invoke('map:find-nearby-markers', payload),
  prepareBulkUnmark: () => ipcRenderer.invoke('map:prepare-bulk-unmark'),
  getMarkedLocationsSummary: (onlyVisibleCategories: boolean) =>
    ipcRenderer.invoke('map:get-marked-summary', onlyVisibleCategories),
  unmarkLocation: (item: {
    provider: string;
    id: string;
    lat?: number;
    lng?: number;
    storageKey?: string;
    itemKey?: string;
  }) => ipcRenderer.invoke('map:unmark-location', item),
  finishBulkUnmark: (opts: { restoreHideFound?: boolean; changedCount?: number }) =>
    ipcRenderer.invoke('map:finish-bulk-unmark', opts),
  setMapProximityRadius: (payload: {
    visible: boolean;
    radiusDistance: number;
    deltaMapX: number;
    deltaMapY: number;
    activeColor?: string | null;
  }) => ipcRenderer.invoke('map:set-proximity-radius', payload),
  setDrawerWidth: (widthPx: number) => ipcRenderer.invoke('map:set-drawer-width', widthPx),
  centerMapOnPlayer: () => ipcRenderer.invoke('map:center-player'),
  setMapKeepIconVisible: (enabled: boolean) =>
    ipcRenderer.invoke('map:set-keep-icon-visible', enabled),
  updateMapMarker: (payload: {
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
  }) => ipcRenderer.invoke('map:update-marker', payload),
  setMapIcon: (payload: { iconFileName: string; anchorBottom?: boolean }) =>
    ipcRenderer.invoke('map:set-icon', payload),
  plotTestMarker: (payload: {
    iconFileName: string;
    anchorBottom?: boolean;
    radiusVisible?: boolean;
    radiusDistance?: number;
    deltaMapX?: number;
    deltaMapY?: number;
    keepIconVisible?: boolean;
  }) => ipcRenderer.invoke('map:plot-test-marker', payload),
  onMapMarkerDragged: (cb: (pos: { mapX: number; mapY: number }) => void) => {
    ipcRenderer.on('map:marker-dragged', (_event, data) => cb(data));
  },
  onMapProximityRecheck: (cb: () => void) => {
    ipcRenderer.on('map:proximity-recheck', () => cb());
  },
  onMapEngineInfo: (cb: (info: { detected: boolean; engine: string; center?: { mapX: number; mapY: number } }) => void) => {
    ipcRenderer.on('map:engine-info', (_event, data) => cb(data));
  },
  onMapUrlChanged: (cb: (url: string) => void) => {
    ipcRenderer.on('map:url-changed', (_event, url) => cb(url));
  },
  pickExecutable: () => ipcRenderer.invoke('emulator:pick-exe'),
  listOpenWindows: () => ipcRenderer.invoke('emulator:list-open-windows'),
  launchExecutable: (exePath: string) => ipcRenderer.invoke('emulator:launch-exe', exePath),
  checkEmulatorConfig: (exePath: string, emulator: string) =>
    ipcRenderer.invoke('emulator:check-config', exePath, emulator),
  connectEmulator: (params: { emulator: string; host: string; port: number }) =>
    ipcRenderer.invoke('emulator:connect', params),
  disconnectEmulator: () => ipcRenderer.invoke('emulator:disconnect'),
  startPolling: (config: unknown) => ipcRenderer.invoke('emulator:start-polling', config),
  stopPolling: () => ipcRenderer.invoke('emulator:stop-polling'),
  runScan: (params: unknown) => ipcRenderer.invoke('emulator:run-scan', params),
  cancelScan: () => ipcRenderer.invoke('emulator:cancel-scan'),
  resetScan: () => ipcRenderer.invoke('emulator:reset-scan'),
  onWorkerEvent: (callback: (event: { type: string; payload?: unknown }) => void) => {
    ipcRenderer.on('worker:event', (_event, data) => callback(data));
  },
  saveProfiles: (profiles: unknown[]) => ipcRenderer.invoke('storage:save-profiles', profiles),
  loadProfiles: () => ipcRenderer.invoke('storage:load-profiles'),
  listGamePresets: () => ipcRenderer.invoke('presets:list'),
  saveGamePreset: (preset: unknown) => ipcRenderer.invoke('presets:save', preset),
  deleteGamePreset: (fileName: string) => ipcRenderer.invoke('presets:delete', fileName),
  openGamePresetsFolder: () => ipcRenderer.invoke('presets:open-folder'),
  openSaveConverterWindow: () => ipcRenderer.invoke('save-converter:open-window'),
  onSaveConverterOpenMap: (cb: (url: string) => void) => {
    ipcRenderer.on('save-converter:request-open-map', (_event, url) => cb(url));
  }
});
