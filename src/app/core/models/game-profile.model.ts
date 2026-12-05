import {
  CalibrationConfig,
  EmulatorType,
  MemoryConfig,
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

export interface GameProfile {
  id: string;
  title: string;
  mapUrl: string;
  provider: string;
  emulator: EmulatorType;
  host: string;
  port: number;
  executablePath?: string;
  gameId: string;
  playerIconId: string;
  memoryConfig: MemoryConfig;
  calibration: CalibrationConfig;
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
    label: 'JeanRopke (Início)',
    title: 'JeanRopke — Página Inicial',
    provider: 'JeanRopke',
    url: 'https://jeanropke.github.io/',
    defaultGameId: ''
  },
  {
    id: 'jeanropke-gta3',
    label: 'JeanRopke (GTA III)',
    title: 'GTA III — Liberty City (JeanRopke)',
    provider: 'JeanRopke',
    url: 'https://jeanropke.github.io/GTAIIIMap/',
    defaultGameId: 'SLUS-20062'
  },
  {
    id: 'mapgenie-home',
    label: 'MapGenie (Início)',
    title: 'MapGenie — Página Inicial',
    provider: 'MapGenie',
    url: 'https://mapgenie.io/',
    defaultGameId: ''
  },
  {
    id: 'mapgenie-gta3',
    label: 'MapGenie (GTA III)',
    title: 'GTA III — Liberty City (MapGenie)',
    provider: 'MapGenie',
    url: 'https://mapgenie.io/grand-theft-auto-3/maps/liberty-city',
    defaultGameId: 'SLUS-20062'
  }
];

export function createInitialProfile(): GameProfile {
  return {
    id: `profile-${Date.now()}`,
    title: 'GTA III — Liberty City (JeanRopke)',
    mapUrl: 'https://jeanropke.github.io/GTAIIIMap/',
    provider: 'JeanRopke',
    emulator: 'pcsx2',
    host: '127.0.0.1',
    port: 28011,
    executablePath: '',
    gameId: 'SLUS-20062',
    playerIconId: 'arrow-cyan',
    memoryConfig: createDefaultMemoryConfig(),
    calibration: createDefaultCalibrationConfig(),
    updatedAt: Date.now()
  };
}

