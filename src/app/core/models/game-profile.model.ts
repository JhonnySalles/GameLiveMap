import {
  CalibrationConfig,
  EmulatorType,
  MemoryConfig,
  WorldDimensions,
  createDefaultCalibrationConfig,
  createDefaultMemoryConfig
} from './telemetry.model';

export interface PlayerIconOption {
  id: string;
  label: string;
  fileName: string;
  anchorBottom?: boolean;
}

export const PLAYER_ICONS: PlayerIconOption[] = [
  { id: 'arrow-cyan', label: 'Seta GPS', fileName: 'arrow-cyan.png' },
  { id: 'pin-red', label: 'Pino Clássico', fileName: 'pin-red.png', anchorBottom: true },
  { id: 'crosshair-gold', label: 'Mira Dourada', fileName: 'crosshair-gold.png' },
  { id: 'radar-green', label: 'Radar Neon', fileName: 'radar-green.png' },
  { id: 'star-violet', label: 'Estrela', fileName: 'star-violet.png' }
];

export interface AlertConfig {
  enableProximityAlerts: boolean;
  onlyActiveMarkers: boolean;
  /** Raio de validação em unidades de distância do mapa/mundo (independente do zoom). */
  radiusDistance: number;
  /** Campo legado mantido opcional apenas para migração de perfis antigos. */
  radiusPx?: number;
}

export interface ScannerConfig {
  startHex: string;
  endHex: string;
  exactValue: string;
}

export interface TestCoordsConfig {
  mapX: string;
  mapY: string;
}

export function createDefaultAlertConfig(): AlertConfig {
  return {
    enableProximityAlerts: false,
    onlyActiveMarkers: true,
    radiusDistance: 120
  };
}

export function createDefaultScannerConfig(): ScannerConfig {
  return {
    startHex: '0x00100000',
    endHex: '0x02000000',
    exactValue: '0'
  };
}

export interface GameProfile {
  id: string;
  title: string;
  mapUrl: string;
  provider: string;
  emulator?: EmulatorType;
  host?: string;
  port?: number;
  executablePath?: string;
  gameId?: string;
  gameHash?: string;
  presetId?: string;
  worldDimensions?: WorldDimensions;
  autoFitWorldBounds?: boolean;
  playerIconId: string;
  keepIconVisible?: boolean;
  memoryConfig: MemoryConfig;
  calibration: CalibrationConfig;
  alerts: AlertConfig;
  scannerConfig?: ScannerConfig;
  testCoords?: TestCoordsConfig;
  updatedAt: number;
}

export interface QuickMapPreset {
  id: string;
  label: string;
  title: string;
  provider: string;
  url: string;
  defaultGameId: string;
}

export const QUICK_MAP_PRESETS: QuickMapPreset[] = [
  {
    id: 'jeanropke-home',
    label: 'JeanRopke',
    title: 'JeanRopke — Mapa Interativo',
    provider: 'JeanRopke',
    url: 'https://jeanropke.github.io/',
    defaultGameId: ''
  },
  {
    id: 'mapgenie-home',
    label: 'MapGenie',
    title: 'MapGenie — Mapa Interativo',
    provider: 'MapGenie',
    url: 'https://mapgenie.io/',
    defaultGameId: ''
  }
];

export function createInitialProfile(): GameProfile {
  return {
    id: `profile-${Date.now()}`,
    title: 'JeanRopke — Mapa Interativo',
    mapUrl: 'https://jeanropke.github.io/',
    provider: 'JeanRopke',
    emulator: 'pcsx2',
    host: '127.0.0.1',
    port: 28011,
    executablePath: '',
    gameId: '',
    playerIconId: 'arrow-cyan',
    keepIconVisible: false,
    memoryConfig: createDefaultMemoryConfig(),
    calibration: createDefaultCalibrationConfig(),
    alerts: createDefaultAlertConfig(),
    scannerConfig: createDefaultScannerConfig(),
    testCoords: { mapX: '0', mapY: '0' },
    updatedAt: Date.now()
  };
}

