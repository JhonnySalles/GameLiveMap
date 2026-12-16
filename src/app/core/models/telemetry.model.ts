export type EmulatorType = 'pcsx2' | 'retroarch' | 'none';
export type MemoryDataType = 'float32' | 'int32';
export type TelemetryResolverType =
  | 'generic'
  | 'gta1-ps1'
  | 'gta2-ps1'
  | 'gta3-renderware'
  | 'gtavc-renderware'
  | 'gtalcs-renderware'
  | 'gtavcs-renderware'
  | 'gtasa-renderware';
export type ScanCondition = 'unknown' | 'exact' | 'changed' | 'unchanged' | 'increased' | 'decreased';

export interface MemoryConfig {
  resolverType?: TelemetryResolverType;
  addressHex: string;
  isPointer: boolean;
  matrixPointerOffset?: string;
  offsetX: string;
  offsetY: string;
  offsetZ: string;
  offsetAngle: string;
  offsetForwardX?: string;
  offsetForwardY?: string;
  fallbackPosOffsetX?: string;
  fallbackPosOffsetY?: string;
  fallbackPosOffsetZ?: string;
  fallbackAngleOffset?: string;
  inVehicleFlagOffset?: string;
  inVehicleFlagMask?: number;
  vehiclePointerOffset?: string;
  remotePointerAddressHex?: string;
  dataType: MemoryDataType;
  pollIntervalMs: number;
}

export interface WorldDimensions {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  width: number;
  height: number;
  /**
   * When true, game Y grows toward south (screen-like / DMA GTA 1).
   * Projection mirrors Y about (minY+maxY)/2 so MapGenie north stays up.
   */
  ySouthPositive?: boolean;
}

export interface MapGeoBounds {
  west: number;
  east: number;
  south: number;
  north: number;
  crsType?: string;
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
  projectionMode?: 'linear' | 'mercator';
  worldBounds?: WorldDimensions;
  mapBounds?: MapGeoBounds;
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
  gameHash?: string;
  gameVersion?: string;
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
    resolverType: 'gta3-renderware',
    addressHex: '0x00510380',
    isPointer: true,
    matrixPointerOffset: '',
    offsetX: '0x30',
    offsetY: '0x34',
    offsetZ: '0x38',
    offsetAngle: '',
    offsetForwardX: '0x10',
    offsetForwardY: '0x14',
    inVehicleFlagOffset: '0x358',
    inVehicleFlagMask: 255,
    vehiclePointerOffset: '0x354',
    remotePointerAddressHex: '0x00510384',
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

export function latToMercatorDegY(latDeg: number): number {
  const clamped = Math.max(-85.051129, Math.min(85.051129, latDeg));
  return (180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + (clamped * Math.PI) / 360));
}

export function mercatorDegYToLat(mercDegY: number): number {
  const clampedDeg = Math.max(-180, Math.min(180, mercDegY));
  return (360 / Math.PI) * Math.atan(Math.exp((clampedDeg * Math.PI) / 180)) - 90;
}

/**
 * Converte coordenadas 3D da memória para coordenadas 2D do mapa respeitando SEMPRE
 * `scaleX`, `scaleY`, `baseGameX/Y`, `baseMapX/Y` e `adjustOffsetX/Y` (tanto em modo linear quanto WebMercator).
 */
export function projectGameToMap(
  gameX: number,
  gameY: number,
  cal: CalibrationConfig
): { mapX: number; mapY: number } {
  const wb = cal.worldBounds;
  const effectiveY =
    wb?.ySouthPositive === true ? wb.minY + wb.maxY - gameY : gameY;

  const baseProjectedX = cal.baseMapX + (gameX - cal.baseGameX) * cal.scaleX;

  if (cal.projectionMode === 'mercator') {
    const baseMercDegY = latToMercatorDegY(cal.baseMapY);
    const projectedMercDegY = baseMercDegY + (effectiveY - cal.baseGameY) * cal.scaleY;
    const baseProjectedY = mercatorDegYToLat(projectedMercDegY);
    return {
      mapX: baseProjectedX + cal.adjustOffsetX,
      mapY: baseProjectedY + cal.adjustOffsetY
    };
  }

  const baseProjectedY = cal.baseMapY + (effectiveY - cal.baseGameY) * cal.scaleY;
  return {
    mapX: baseProjectedX + cal.adjustOffsetX,
    mapY: baseProjectedY + cal.adjustOffsetY
  };
}

/**
 * Calcula `scaleX` e `scaleY` exatos a partir de 2 pontos conhecidos (Ponto 1 ancorado -> Ponto 2 atual/arrastado).
 */
export function computeScaleFromTwoPoints(
  p1Game: { x: number; y: number },
  p1Map: { mapX: number; mapY: number },
  p2Game: { x: number; y: number },
  p2Map: { mapX: number; mapY: number },
  projectionMode: 'linear' | 'mercator' | undefined,
  fallbackScale: { scaleX: number; scaleY: number }
): { scaleX: number; scaleY: number } {
  const dGameX = p2Game.x - p1Game.x;
  const dGameY = p2Game.y - p1Game.y;

  const scaleX =
    Math.abs(dGameX) > 1.0
      ? Number(((p2Map.mapX - p1Map.mapX) / dGameX).toFixed(10))
      : fallbackScale.scaleX;

  let scaleY = fallbackScale.scaleY;
  if (Math.abs(dGameY) > 1.0) {
    if (projectionMode === 'mercator') {
      const dMercDegY = latToMercatorDegY(p2Map.mapY) - latToMercatorDegY(p1Map.mapY);
      scaleY = Number((dMercDegY / dGameY).toFixed(10));
    } else {
      scaleY = Number(((p2Map.mapY - p1Map.mapY) / dGameY).toFixed(10));
    }
  }

  return { scaleX, scaleY };
}

export function isPlaceholderGlobalMercatorBounds(bounds?: MapGeoBounds | null): boolean {
  if (!bounds) {
    return false;
  }
  return (
    Boolean(bounds.crsType && bounds.crsType.toUpperCase().includes('3857')) &&
    Math.abs(bounds.east - bounds.west) >= 350 &&
    Math.abs(bounds.north - bounds.south) >= 160
  );
}

/**
 * Calcula automaticamente a calibração entre as dimensões do mundo 3D do jogo
 * (ex: [-2000..2000] ou [-3000..3000]) e os bounds geográficos/tiles do mapa web carregado (MapGenie / JeanRopke).
 */
export function computeCalibrationFromBounds(
  world: WorldDimensions,
  bounds: MapGeoBounds,
  preserveAdjust?: { adjustOffsetX?: number; adjustOffsetY?: number }
): CalibrationConfig | null {
  if (isPlaceholderGlobalMercatorBounds(bounds)) {
    return null;
  }
  const worldW = world.maxX - world.minX;
  const worldH = world.maxY - world.minY;
  const mapW = bounds.east - bounds.west;
  const mapH = bounds.north - bounds.south;
  if (!Number.isFinite(worldW) || !Number.isFinite(worldH) || Math.abs(worldW) < 1e-6 || Math.abs(worldH) < 1e-6) {
    return null;
  }
  if (!Number.isFinite(mapW) || !Number.isFinite(mapH) || Math.abs(mapW) < 1e-6 || Math.abs(mapH) < 1e-6) {
    return null;
  }

  const isMercator =
    Boolean(bounds.crsType && bounds.crsType.toUpperCase().includes('3857')) &&
    Math.abs(bounds.north) <= 90 &&
    Math.abs(bounds.south) <= 90 &&
    Math.abs(bounds.east) <= 360 &&
    Math.abs(bounds.west) <= 360;

  const scaleX = mapW / worldW;
  const worldCenterX = (world.minX + world.maxX) / 2;
  const worldCenterY = (world.minY + world.maxY) / 2;
  const mapCenterX = (bounds.west + bounds.east) / 2;

  let scaleY: number;
  let mapCenterY: number;
  if (isMercator) {
    const mercSouthDeg = latToMercatorDegY(bounds.south);
    const mercNorthDeg = latToMercatorDegY(bounds.north);
    scaleY = (mercNorthDeg - mercSouthDeg) / worldH;
    mapCenterY = mercatorDegYToLat((mercSouthDeg + mercNorthDeg) / 2);
  } else {
    scaleY = mapH / worldH;
    mapCenterY = (bounds.south + bounds.north) / 2;
  }

  return {
    scaleX: Number(scaleX.toFixed(10)),
    scaleY: Number(scaleY.toFixed(10)),
    baseGameX: Number(worldCenterX.toFixed(4)),
    baseGameY: Number(worldCenterY.toFixed(4)),
    baseMapX: Number(mapCenterX.toFixed(6)),
    baseMapY: Number(mapCenterY.toFixed(6)),
    adjustOffsetX: preserveAdjust?.adjustOffsetX ?? 0,
    adjustOffsetY: preserveAdjust?.adjustOffsetY ?? 0,
    projectionMode: isMercator ? 'mercator' : 'linear',
    worldBounds: { ...world },
    mapBounds: { ...bounds }
  };
}

/**
 * Converte um raio de alerta definido em unidades do mapa/mundo (`radiusDistance`)
 * para deltas equivalentes nas coordenadas geográficas/tiles do mapa (`deltaMapX`, `deltaMapY`),
 * garantindo área coerente e escalonamento proporcional ao zoom (tanto Linear quanto WebMercator).
 */
export function computeRadiusMapDeltas(
  radiusDistance: number,
  cal: CalibrationConfig,
  mapBounds?: MapGeoBounds,
  referenceLat?: number
): { deltaMapX: number; deltaMapY: number } {
  const safeDist = Number.isFinite(radiusDistance) ? Math.max(5, radiusDistance) : 120;
  const hasCalibratedScale = Boolean(
    cal.worldBounds ||
      cal.mapBounds ||
      Math.abs(cal.scaleX - 1) > 1e-6 ||
      Math.abs(cal.scaleY + 1) > 1e-6
  );

  if (hasCalibratedScale) {
    const sx = Math.abs(cal.scaleX) > 1e-9 ? Math.abs(cal.scaleX) : 1;
    const sy = Math.abs(cal.scaleY) > 1e-9 ? Math.abs(cal.scaleY) : sx;
    const deltaMapX = safeDist * sx;

    if (cal.projectionMode === 'mercator') {
      const refLat = Number.isFinite(referenceLat) ? Number(referenceLat) : cal.baseMapY;
      const mercY = latToMercatorDegY(refLat);
      const nextLat = mercatorDegYToLat(mercY + safeDist * sy);
      const deltaMapY = Math.max(1e-9, Math.abs(nextLat - refLat));
      return { deltaMapX, deltaMapY };
    }

    return { deltaMapX, deltaMapY: safeDist * sy };
  }

  const effectiveBounds = cal.mapBounds ?? mapBounds;
  if (effectiveBounds && !isPlaceholderGlobalMercatorBounds(effectiveBounds)) {
    const mapW = Math.abs(effectiveBounds.east - effectiveBounds.west);
    const mapH = Math.abs(effectiveBounds.north - effectiveBounds.south);
    if (mapW > 1e-6 && mapH > 1e-6) {
      const refWorldSpan = 4000;
      const sx = mapW / refWorldSpan;
      const deltaMapX = safeDist * sx;
      const isMercator =
        Boolean(effectiveBounds.crsType && effectiveBounds.crsType.toUpperCase().includes('3857')) &&
        Math.abs(effectiveBounds.north) <= 90 &&
        Math.abs(effectiveBounds.south) <= 90;

      if (isMercator) {
        const mercSpan = Math.abs(
          latToMercatorDegY(effectiveBounds.north) - latToMercatorDegY(effectiveBounds.south)
        );
        const sy = mercSpan / refWorldSpan;
        const refLat = Number.isFinite(referenceLat)
          ? Number(referenceLat)
          : (effectiveBounds.south + effectiveBounds.north) / 2;
        const nextLat = mercatorDegYToLat(latToMercatorDegY(refLat) + safeDist * sy);
        const deltaMapY = Math.max(1e-9, Math.abs(nextLat - refLat));
        return { deltaMapX, deltaMapY };
      }

      const sy = mapH / refWorldSpan;
      return { deltaMapX, deltaMapY: safeDist * sy };
    }
  }

  return { deltaMapX: 0, deltaMapY: 0 };
}

/**
 * Incrementa ou decrementa um valor de escala na ordem de grandeza do maior numeral
 * significativo (limitado à casa das unidades `<= 1`), evitando saltos de ±1 em escalas decimais.
 */
export function stepScaleValue(value: number, direction: 1 | -1): number {
  const dir = direction >= 0 ? 1 : -1;
  if (!Number.isFinite(value) || value === 0) {
    return dir * 0.00001;
  }

  const abs = Math.abs(value);
  const expParts = abs.toExponential(12).split('e');
  const mantissa = Number(expParts[0]);
  const parsedExp = Number(expParts[1]);

  let stepExp = Math.min(0, parsedExp);
  const movingTowardZero = dir * Math.sign(value) < 0;
  const isExactPowerOfTen = parsedExp <= 0 && Math.abs(mantissa - 1) < 1e-11;
  if (movingTowardZero && isExactPowerOfTen && stepExp > -10) {
    stepExp -= 1;
  }

  const step = Math.pow(10, stepExp);
  const rawNext = value + dir * step;

  const fixedOrig =
    abs < 1e-6 || abs >= 1e15 ? value.toFixed(12).replace(/\.?0+$/, '') : String(value);
  const dotIdx = fixedOrig.indexOf('.');
  const origDecimals = dotIdx >= 0 ? fixedOrig.length - dotIdx - 1 : 0;
  const stepDecimals = Math.max(0, -stepExp);
  const roundDecimals = Math.min(12, Math.max(origDecimals, stepDecimals));

  return Number(rawNext.toFixed(roundDecimals));
}

