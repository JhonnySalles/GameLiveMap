import {
  CalibrationConfig,
  computeCalibrationFromBounds,
  computeRadiusMapDeltas,
  createDefaultCalibrationConfig,
  projectGameToMap
} from './telemetry.model';

describe('TelemetryModel & Map-Distance Radius', () => {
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
});

