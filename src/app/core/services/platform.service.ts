import { Injectable, inject, signal } from '@angular/core';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { LogLevel } from '../config/runtime-env.model';
import { GameProfile } from '../models/game-profile.model';
import { GamePresetManifest } from '../models/game-preset.model';
import {
  EmulatorConnectionStatus,
  EmulatorType,
  MapGeoBounds,
  MemoryConfig,
  PlayerTelemetry,
  ScanCondition,
  ScanState
} from '../models/telemetry.model';
import { LoggerService } from './logger.service';

export type AppPlatform = 'desktop-electron' | 'mobile-android' | 'web';

export interface OpenWindowProcess {
  pid: number;
  processName: string;
  windowTitle: string;
  executablePath?: string;
  detectedEmulator?: 'pcsx2' | 'retroarch';
}

export interface NearbyMapMarker {
  id: string;
  label: string;
  distancePx: number;
  distanceMap?: number;
  color: string | null;
}

export interface MarkedLocationItem {
  provider: string;
  id: string;
  title: string;
  lat?: number;
  lng?: number;
  storageKey?: string;
  itemKey?: string;
}

export interface MarkedLocationsSummary {
  provider: string;
  total: number;
  items: MarkedLocationItem[];
}

export interface UnmarkLocationResult {
  ok: boolean;
  skipped?: boolean;
  error?: string;
}

export interface MapEngineInfo {
  detected: boolean;
  engine: 'leaflet' | 'mapbox' | 'none';
  center?: { mapX: number; mapY: number };
  mapBounds?: MapGeoBounds;
  diagnostic?: string;
}

export interface DesktopTelemetryConfig {
  sentryDsn: string;
  sentryEnabled: boolean;
  sentryEnvironment: string;
  tracesSampleRate: number;
  logLevel: LogLevel;
  release: string;
  logsPath: string;
}

export interface DesktopBridge {
  getInfo: () => Promise<{
    runtime: 'electron';
    version: string;
    electron: string;
    node: string;
    workerActive: boolean;
  }>;
  getTelemetryConfig?: () => Promise<DesktopTelemetryConfig>;
  writeLog?: (payload: {
    level: LogLevel;
    scope: string;
    message: string;
    context?: Record<string, unknown>;
    stack?: string;
    forwardToSentry?: boolean;
  }) => Promise<boolean>;
  openLogsFolder?: () => Promise<string>;
  openExternalMap: (url: string) => Promise<boolean>;
  // Controles de WebContentsView do mapa
  loadMapView: (url: string) => Promise<boolean>;
  setMapVisible: (visible: boolean) => Promise<void>;
  getMapEngineInfo: () => Promise<MapEngineInfo>;
  openMapDevTools: () => Promise<boolean>;
  showMapToast: (message: string, borderColor?: string) => Promise<boolean>;
  setMapProximityBanner?: (payload: {
    visible: boolean;
    id?: string;
    label?: string;
    distancePx?: number;
    distanceMap?: number;
    extraCount?: number;
    borderColor?: string | null;
  }) => Promise<boolean>;
  onMapProximityBannerDismissed?: (cb: () => void) => void;
  findNearbyMarkers: (payload: {
    mapX: number;
    mapY: number;
    radiusDistance: number;
    deltaMapX: number;
    deltaMapY: number;
    onlyActive: boolean;
  }) => Promise<NearbyMapMarker[]>;
  prepareBulkUnmark?: () => Promise<{ provider: string; toggledHideFound: boolean }>;
  getMarkedLocationsSummary?: (onlyVisibleCategories: boolean) => Promise<MarkedLocationsSummary>;
  unmarkLocation?: (item: MarkedLocationItem) => Promise<UnmarkLocationResult>;
  finishBulkUnmark?: (opts: { restoreHideFound?: boolean; changedCount?: number }) => Promise<boolean>;
  setMapProximityRadius: (payload: {
    visible: boolean;
    radiusDistance: number;
    deltaMapX: number;
    deltaMapY: number;
    activeColor?: string | null;
  }) => Promise<boolean>;
  setDrawerWidth: (widthPx: number) => Promise<void>;
  centerMapOnPlayer: () => Promise<boolean>;
  setMapKeepIconVisible?: (enabled: boolean) => Promise<boolean>;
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
  }) => Promise<boolean>;
  setMapIcon: (payload: { iconFileName: string; anchorBottom?: boolean }) => Promise<void>;
  plotTestMarker: (payload: {
    iconFileName: string;
    anchorBottom?: boolean;
    radiusVisible?: boolean;
    radiusDistance?: number;
    deltaMapX?: number;
    deltaMapY?: number;
    keepIconVisible?: boolean;
  }) => Promise<boolean>;
  onMapMarkerDragged: (cb: (pos: { mapX: number; mapY: number }) => void) => void;
  onMapProximityRecheck?: (cb: () => void) => void;
  onMapEngineInfo: (cb: (info: MapEngineInfo) => void) => void;
  onMapUrlChanged: (cb: (url: string) => void) => void;
  // Emulador / Worker / Storage
  pickExecutable: () => Promise<string | null>;
  listOpenWindows: () => Promise<OpenWindowProcess[]>;
  launchExecutable: (exePath: string) => Promise<{ ok: boolean; error?: string }>;
  checkEmulatorConfig: (exePath: string, emulator: EmulatorType) => Promise<{ ok: boolean; warning?: string }>;
  connectEmulator: (params: { emulator: EmulatorType; host: string; port: number }) => Promise<EmulatorConnectionStatus>;
  disconnectEmulator: () => Promise<void>;
  startPolling: (config: MemoryConfig) => Promise<void>;
  stopPolling: () => Promise<void>;
  runScan: (params: {
    mode: 'first' | 'next';
    condition: ScanCondition;
    value?: number;
    startHex?: string;
    endHex?: string;
  }) => Promise<void>;
  cancelScan: () => Promise<void>;
  resetScan: () => Promise<void>;
  onWorkerEvent: (callback: (event: { type: string; payload?: unknown }) => void) => void;
  saveProfiles: (profiles: GameProfile[]) => Promise<void>;
  loadProfiles: () => Promise<GameProfile[]>;
  listGamePresets: () => Promise<GamePresetManifest[]>;
  saveGamePreset: (preset: GamePresetManifest) => Promise<{ ok: boolean; fileName?: string; folderPath?: string; error?: string }>;
  deleteGamePreset: (fileName: string) => Promise<boolean>;
  openGamePresetsFolder: () => Promise<string>;
  openSaveConverterWindow?: () => Promise<boolean>;
  onSaveConverterOpenMap?: (cb: (url: string) => void) => void;
}

declare global {
  interface Window {
    gameLiveMapDesktop?: DesktopBridge;
  }
}

export interface AndroidMapWebViewPlugin {
  loadUrl(options: { url: string; topInsetPx?: number }): Promise<void>;
  setVisible(options: { visible: boolean; topInsetPx?: number }): Promise<void>;
  setTopInset(options: { topInsetPx: number }): Promise<void>;
  setOverlayState(options: { overlayOpen: boolean }): Promise<void>;
  addListener(
    eventName: 'urlChanged',
    listenerFunc: (data: { url: string }) => void
  ): Promise<{ remove: () => Promise<void> }>;
}

const AndroidMapWebView = registerPlugin<AndroidMapWebViewPlugin>('MapWebView');

@Injectable({ providedIn: 'root' })
export class PlatformService {
  private readonly logger = inject(LoggerService);
  readonly platform = signal<AppPlatform>(this.detectPlatform());
  readonly workerActive = signal<boolean>(false);

  constructor() {
    this.logger.setSessionContext({ platform: this.platform() });
    void this.loadDesktopInfo();
  }

  private detectPlatform(): AppPlatform {
    if (typeof window !== 'undefined' && window.gameLiveMapDesktop) {
      return 'desktop-electron';
    }
    if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
      return 'mobile-android';
    }
    return 'web';
  }

  private async loadDesktopInfo(): Promise<void> {
    if (typeof window !== 'undefined' && window.gameLiveMapDesktop) {
      try {
        const info = await window.gameLiveMapDesktop.getInfo();
        this.workerActive.set(info.workerActive);
      } catch (err) {
        this.workerActive.set(false);
        this.logger.warn('PlatformService', 'Falha ao obter informacoes do desktop bridge', {
          error: err instanceof Error ? err.message : String(err)
        });
      }
    }
  }

  get isDesktop(): boolean {
    return this.platform() === 'desktop-electron';
  }

  get isMobileAndroid(): boolean {
    return this.platform() === 'mobile-android';
  }

  async openMapUrl(url: string, topInsetPx?: number): Promise<void> {
    if (typeof window !== 'undefined' && window.gameLiveMapDesktop) {
      await window.gameLiveMapDesktop.loadMapView(url);
      return;
    }
    if (this.isMobileAndroid) {
      try {
        await AndroidMapWebView.loadUrl({ url, topInsetPx });
        return;
      } catch (err) {
        this.logger.warn('PlatformService', 'Falha ao abrir URL no MapWebView nativo Android', {
          url,
          error: err instanceof Error ? err.message : String(err)
        });
      }
    }
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  async setAndroidMapVisible(visible: boolean, topInsetPx?: number): Promise<void> {
    if (!this.isMobileAndroid) {
      return;
    }
    try {
      await AndroidMapWebView.setVisible({ visible, topInsetPx });
    } catch {
      // Ignora em ambiente sem bridge nativo
    }
  }

  async setAndroidOverlayState(overlayOpen: boolean): Promise<void> {
    if (!this.isMobileAndroid) {
      return;
    }
    try {
      await AndroidMapWebView.setOverlayState({ overlayOpen });
    } catch {
      // Ignora em ambiente sem bridge nativo
    }
  }

  async setAndroidTopInset(topInsetPx: number): Promise<void> {
    if (!this.isMobileAndroid) {
      return;
    }
    try {
      await AndroidMapWebView.setTopInset({ topInsetPx });
    } catch {
      // Ignora em ambiente sem bridge nativo
    }
  }

  onAndroidMapUrlChanged(cb: (url: string) => void): void {
    if (!this.isMobileAndroid) {
      return;
    }
    void AndroidMapWebView.addListener('urlChanged', (data) => {
      if (data?.url) {
        cb(data.url);
      }
    }).catch(() => undefined);
  }
}

@Injectable({ providedIn: 'root' })
export class EmulatorBridgeService {
  private readonly logger = inject(LoggerService);
  readonly status = signal<EmulatorConnectionStatus>({
    connected: false,
    memoryValid: false,
    emulator: 'none'
  });

  readonly telemetry = signal<PlayerTelemetry | null>(null);
  readonly pollingActive = signal<boolean>(false);
  readonly scanState = signal<ScanState>({
    scanning: false,
    progress: 0,
    totalFound: 0,
    candidates: []
  });

  private wsClient: WebSocket | null = null;
  readonly remoteWsConnected = signal<boolean>(false);

  constructor() {
    this.registerDesktopListeners();
  }

  private registerDesktopListeners(): void {
    const bridge = typeof window !== 'undefined' ? window.gameLiveMapDesktop : undefined;
    if (!bridge?.onWorkerEvent) {
      return;
    }
    bridge.onWorkerEvent((evt) => {
      if (evt.type === 'emulator:status' && evt.payload) {
        this.status.set(evt.payload as EmulatorConnectionStatus);
      } else if (evt.type === 'telemetry:update' && evt.payload) {
        this.telemetry.set(evt.payload as PlayerTelemetry);
      } else if (evt.type === 'scan:update' && evt.payload) {
        this.scanState.set(evt.payload as ScanState);
      }
    });
  }

  async connectDesktop(emulator: EmulatorType, host: string, port: number): Promise<EmulatorConnectionStatus> {
    const bridge = window.gameLiveMapDesktop;
    if (!bridge) {
      const offline: EmulatorConnectionStatus = {
        connected: false,
        memoryValid: false,
        emulator,
        warning: 'Conexão direta com emulador disponível apenas no app Windows (.exe). Use o WebSocket LAN no celular/navegador.'
      };
      this.status.set(offline);
      return offline;
    }
    const res = await bridge.connectEmulator({ emulator, host, port });
    this.status.set(res);
    return res;
  }

  async disconnectDesktop(): Promise<void> {
    this.pollingActive.set(false);
    if (window.gameLiveMapDesktop) {
      await window.gameLiveMapDesktop.stopPolling();
      await window.gameLiveMapDesktop.disconnectEmulator();
    }
    this.status.set({ connected: false, memoryValid: false, emulator: 'none' });
  }

  async startPolling(config: MemoryConfig): Promise<void> {
    if (!window.gameLiveMapDesktop) {
      return;
    }
    await window.gameLiveMapDesktop.startPolling(config);
    this.pollingActive.set(true);
  }

  async stopPolling(): Promise<void> {
    if (window.gameLiveMapDesktop) {
      await window.gameLiveMapDesktop.stopPolling();
    }
    this.pollingActive.set(false);
  }

  async runScan(params: {
    mode: 'first' | 'next';
    condition: ScanCondition;
    value?: number;
    startHex?: string;
    endHex?: string;
  }): Promise<void> {
    if (!window.gameLiveMapDesktop) {
      return;
    }
    await window.gameLiveMapDesktop.runScan(params);
  }

  async cancelScan(): Promise<void> {
    if (window.gameLiveMapDesktop?.cancelScan) {
      await window.gameLiveMapDesktop.cancelScan();
    }
  }

  async resetScan(): Promise<void> {
    this.scanState.set({ scanning: false, progress: 0, totalFound: 0, candidates: [] });
    if (window.gameLiveMapDesktop) {
      await window.gameLiveMapDesktop.resetScan();
    }
  }

  connectRemoteWebSocket(wsUrl: string): void {
    this.disconnectRemoteWebSocket();
    try {
      const ws = new WebSocket(wsUrl);
      this.wsClient = ws;
      ws.onopen = () => {
        this.remoteWsConnected.set(true);
        this.status.update((s) => ({ ...s, connected: true, warning: undefined }));
      };
      ws.onmessage = (msg) => {
        try {
          const data = JSON.parse(String(msg.data)) as PlayerTelemetry;
          this.telemetry.set(data);
          this.status.update((s) => ({
            ...s,
            connected: true,
            memoryValid: true,
            emulator: data.emulator ?? s.emulator,
            gameId: data.gameId ?? s.gameId
          }));
        } catch (err) {
          this.logger.warn('WebSocket', 'Pacote JSON malformado recebido do servidor LAN', {
            error: err instanceof Error ? err.message : String(err)
          });
        }
      };
      ws.onerror = () => {
        this.logger.warn('WebSocket', 'Falha de conexao WebSocket LAN', { wsUrl });
        this.status.update((s) => ({
          ...s,
          connected: false,
          warning: `Não foi possível conectar ao WebSocket (${wsUrl}). Verifique se o GameLiveMap .exe está aberto no PC.`
        }));
      };
      ws.onclose = () => {
        this.remoteWsConnected.set(false);
      };
    } catch (err) {
      this.logger.captureException(err, 'WebSocket:connect', { wsUrl });
      this.status.update((s) => ({
        ...s,
        connected: false,
        warning: err instanceof Error ? err.message : 'Erro ao abrir WebSocket.'
      }));
    }
  }

  disconnectRemoteWebSocket(): void {
    if (this.wsClient) {
      this.wsClient.close();
      this.wsClient = null;
    }
    this.remoteWsConnected.set(false);
  }
}
