import { CalibrationConfig, EmulatorType, MemoryConfig, WorldDimensions } from './telemetry.model';

export interface GameHashes {
  pcsx2Uuid?: string;
  crc32?: string;
  elfName?: string;
  elfMd5?: string;
  elfSha1?: string;
  raMd5?: string;
}

export interface GameLandmark {
  name: string;
  x: number;
  y: number;
  z?: number;
}

export interface ProviderMapPreset {
  provider: string;
  name: string;
  url: string;
  autoFitToMapBounds?: boolean;
  calibration?: CalibrationConfig;
}

export interface GamePresetManifest {
  schemaVersion: 1;
  id: string;
  title: string;
  gameId: string;
  version?: string;
  platform?: string;
  emulator: EmulatorType;
  hashes: GameHashes;
  memoryConfig: MemoryConfig;
  worldDimensions: WorldDimensions & {
    tileGrid?: { cols: number; rows: number; tileSize: number };
    landmarks?: GameLandmark[];
  };
  defaultMapUrl?: string;
  recommendedMaps?: ProviderMapPreset[];
  mapCalibrations?: Record<string, CalibrationConfig>;
  author?: string;
  notes?: string;
  updatedAt?: number;
  /** Preenchido em tempo de execução ('builtin' ou 'user') */
  source?: 'builtin' | 'user';
  fileName?: string;
}

export function extractPresetHashList(hashes?: GameHashes): string[] {
  if (!hashes) {
    return [];
  }
  return [hashes.pcsx2Uuid, hashes.crc32, hashes.elfMd5, hashes.elfSha1, hashes.raMd5]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .map((v) => v.trim().toLowerCase());
}

export function normalizeProviderKey(urlOrProvider: string): string {
  const lower = (urlOrProvider || '').trim().toLowerCase();
  if (lower.includes('mapgenie')) {
    return 'mapgenie';
  }
  if (lower.includes('jeanropke')) {
    return 'jeanropke';
  }
  return lower || 'default';
}

