export type EmulatorType = 'pcsx2' | 'retroarch' | 'none';
export type MemoryDataType = 'float32' | 'int32';
export type ScanCondition = 'unknown' | 'exact' | 'changed' | 'unchanged' | 'increased' | 'decreased';

export interface MemoryConfig {
  addressHex: string;
  isPointer: boolean;
  offsetX: string;
  offsetY: string;
  offsetZ: string;
  offsetAngle: string;
  dataType: MemoryDataType;
  pollIntervalMs: number;
}

export interface CalibrationConfig {
  scaleX: number;
  scaleY: number;
  baseGameX: number;
  baseGameY: number;
  baseMapX: number;
  baseMapY: number;
  adjustOffsetX: number;
  adjustOffsetY: number;
}

export interface PlayerTelemetry {
  x: number;
  y: number;
  z?: number;
  angle?: number;
  mapX?: number;
  mapY?: number;
  gameId?: string;
  emulator: EmulatorType;
  timestamp: number;
}

export interface EmulatorConnectionStatus {
  connected: boolean;
  memoryValid: boolean;
  warning?: string;
  emulator: EmulatorType;
  gameId?: string;
  gameTitle?: string;
  wsPort?: number;
}

export interface ScanCandidate {
  addressHex: string;
  value: number;
}

export interface ScanState {
  scanning: boolean;
  progress: number;
  totalFound: number;
  candidates: ScanCandidate[];
  error?: string;
}

export function createDefaultMemoryConfig(): MemoryConfig {
  return {
    addressHex: '0x0035B8C0',
    isPointer: true,
    offsetX: '0x34',
    offsetY: '0x38',
    offsetZ: '0x3C',
    offsetAngle: '',
    dataType: 'float32',
    pollIntervalMs: 80
  };
}

export function createDefaultCalibrationConfig(): CalibrationConfig {
  return {
    scaleX: 1,
    scaleY: -1,
    baseGameX: 0,
    baseGameY: 0,
    baseMapX: 0,
    baseMapY: 0,
    adjustOffsetX: 0,
    adjustOffsetY: 0
  };
}

/**
 * Converte coordenadas 3D da memória para coordenadas 2D do mapa aplicando escala e ajuste fino (ΔX, ΔY).
 */
export function projectGameToMap(
  gameX: number,
  gameY: number,
  cal: CalibrationConfig
): { mapX: number; mapY: number } {
  const baseProjectedX = cal.baseMapX + (gameX - cal.baseGameX) * cal.scaleX;
  const baseProjectedY = cal.baseMapY + (gameY - cal.baseGameY) * cal.scaleY;
  return {
    mapX: baseProjectedX + cal.adjustOffsetX,
    mapY: baseProjectedY + cal.adjustOffsetY
  };
}
