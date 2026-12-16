import {
  CalibrationConfig,
  computeCalibrationFromBounds,
  computeRadiusMapDeltas,
  createDefaultCalibrationConfig,
  isPlaceholderGlobalMercatorBounds,
  projectGameToMap,
  stepScaleValue
} from './telemetry.model';

describe('TelemetryModel & Map-Distance Radius', () => {
  it('deve incrementar e decrementar escala pela casa mais significativa (stepScaleValue)', () => {
    expect(stepScaleValue(0.00009, -1)).toBe(0.00008);
    expect(stepScaleValue(0.00009, 1)).toBe(0.0001);
    expect(stepScaleValue(0.0001, -1)).toBe(0.00009);
    expect(stepScaleValue(0.000155151, 1)).toBe(0.000255151);
    expect(stepScaleValue(0.000155151, -1)).toBe(0.000055151);
    expect(stepScaleValue(1.0015, 1)).toBe(2.0015);
    expect(stepScaleValue(1.0015, -1)).toBe(0.0015);
    expect(stepScaleValue(-0.00009, 1)).toBe(-0.00008);
    expect(stepScaleValue(-0.0001, 1)).toBe(-0.00009);
  });

  it('deve converter radiusDistance para deltas exatos em modo linear', () => {
    const cal: CalibrationConfig = {
      ...createDefaultCalibrationConfig(),
      scaleX: 0.05,
      scaleY: -0.05,
      projectionMode: 'linear',
      worldBounds: { minX: -2000, maxX: 2000, minY: -2000, maxY: 2000, width: 4000, height: 4000 }
    };

    const deltas = computeRadiusMapDeltas(100, cal);
    expect(deltas.deltaMapX).toBeCloseTo(5, 6);
    expect(deltas.deltaMapY).toBeCloseTo(5, 6);
  });

  it('deve converter radiusDistance em modo WebMercator respeitando a projecao na latitude do jogador', () => {
    const world = { minX: -3000, maxX: 3000, minY: -3000, maxY: 3000, width: 6000, height: 6000 };
    const bounds = { west: -1, east: 1, south: -1, north: 1, crsType: 'EPSG:3857' };
    const cal = computeCalibrationFromBounds(world, bounds)!;

    const p0 = projectGameToMap(1000, 1500, cal);
    const pMovedY = projectGameToMap(1000, 1500 + 150, cal);
    const deltas = computeRadiusMapDeltas(150, cal, bounds, p0.mapY);

    expect(deltas.deltaMapX).toBeCloseTo(150 * Math.abs(cal.scaleX), 8);
    expect(deltas.deltaMapY).toBeCloseTo(Math.abs(pMovedY.mapY - p0.mapY), 7);
  });

  it('deve derivar deltas a partir de mapBounds quando a calibracao ainda esta padrao', () => {
    const cal = createDefaultCalibrationConfig();
    const bounds = { west: -180, east: 180, south: -90, north: 90, crsType: 'Simple' };

    const deltas = computeRadiusMapDeltas(200, cal, bounds);
    expect(deltas.deltaMapX).toBeCloseTo((200 * 360) / 4000, 6);
    expect(deltas.deltaMapY).toBeCloseTo((200 * 180) / 4000, 6);
  });

  it('deve retornar deltas zerados quando nao houver calibracao nem bounds', () => {
    const cal = createDefaultCalibrationConfig();
    const deltas = computeRadiusMapDeltas(120, cal);
    expect(deltas).toEqual({ deltaMapX: 0, deltaMapY: 0 });
  });

  it('deve rejeitar bounds globais padrao EPSG:3857 (-180..180) evitando inflar escala e raio', () => {
    const globalMercator = {
      west: -180,
      east: 180,
      south: -85.051129,
      north: 85.051129,
      crsType: 'EPSG:3857'
    };
    const world = { minX: -3000, maxX: 3000, minY: -3000, maxY: 3000, width: 6000, height: 6000 };

    expect(isPlaceholderGlobalMercatorBounds(globalMercator)).toBeTrue();
    expect(computeCalibrationFromBounds(world, globalMercator)).toBeNull();
    expect(computeRadiusMapDeltas(120, createDefaultCalibrationConfig(), globalMercator)).toEqual({
      deltaMapX: 0,
      deltaMapY: 0
    });
  });

  it('deve espelhar Y na projeção quando worldBounds.ySouthPositive (GTA 1)', () => {
    const world = {
      minX: 0,
      maxX: 256,
      minY: 0,
      maxY: 256,
      width: 256,
      height: 256,
      ySouthPositive: true
    };
    const bounds = { west: -1, east: 1, south: -1, north: 1, crsType: 'Simple' };
    const cal = computeCalibrationFromBounds(world, bounds)!;
    expect(cal).not.toBeNull();
    expect(cal.worldBounds?.ySouthPositive).toBeTrue();

    const mid = projectGameToMap(128, 128, cal);
    const southward = projectGameToMap(128, 128 + 40, cal);
    const northward = projectGameToMap(128, 128 - 40, cal);

    // Game Y+ is south → mapY must decrease (toward south bound).
    expect(southward.mapY).toBeLessThan(mid.mapY);
    // Game Y- is north → mapY must increase (toward north bound).
    expect(northward.mapY).toBeGreaterThan(mid.mapY);
  });

  it('deve calcular escala e deltas exatos para os tile bounds reais do GTA San Andreas no MapGenie', () => {
    const world = { minX: -3000, maxX: 3000, minY: -3000, maxY: 3000, width: 6000, height: 6000 };
    const gtaSaTileBounds = {
      west: -1.40625,
      east: 0,
      south: 0,
      north: 1.4061088,
      crsType: 'EPSG:3857'
    };

    expect(isPlaceholderGlobalMercatorBounds(gtaSaTileBounds)).toBeFalse();
    const cal = computeCalibrationFromBounds(world, gtaSaTileBounds)!;
    expect(cal).not.toBeNull();
    expect(cal.scaleX).toBeCloseTo(1.40625 / 6000, 8);

    const pPlayer = projectGameToMap(2027.043, 996.058, cal);
    const pNorth = projectGameToMap(2027.043, 996.058 + 120, cal);
    const deltas = computeRadiusMapDeltas(120, cal, gtaSaTileBounds, pPlayer.mapY);

    expect(deltas.deltaMapX).toBeCloseTo(120 * (1.40625 / 6000), 7);
    expect(deltas.deltaMapY).toBeCloseTo(Math.abs(pNorth.mapY - pPlayer.mapY), 7);
  });
});

