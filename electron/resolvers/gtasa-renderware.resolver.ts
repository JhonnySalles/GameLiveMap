import { EmulatorAdapter } from '../adapters/base';
import { GameTelemetryResolver, MemoryPollConfig, ResolvedTelemetry } from './base-resolver';
import {
  hasHexOffset,
  isValidPs2Pointer,
  parseHex,
  readRenderWareMatrix,
  resolveRenderWareActiveEntity
} from './shared-memory.utils';

/**
 * Módulo especializado para GTA San Andreas (RenderWare 3.6 — CPlaceable indireto de 2 níveis).
 * Implementa exatamente FindPlayerCoors (0x00263C90) de SLUS_209.46:
 * - Veículo remoto: *0x0070967C
 * - Pedestre base: *0x007095D0 -> redireciona para *(ped + 0x5CC) quando (*(ped + 0x4A5) & 0x01) != 0
 * - Matriz alocada: mat = *(entity + 0x14) -> lê mat + 0x30/0x34/0x38 e forward +0x10/0x14
 * - Fallback quando mat == 0: CSimpleTransform em entity + 0x04/0x08/0x0C e heading +0x10.
 */
export class GtaSaRenderWareResolver implements GameTelemetryResolver {
  readonly id = 'gtasa-renderware' as const;

  async resolve(adapter: EmulatorAdapter, config: MemoryPollConfig): Promise<ResolvedTelemetry | null> {
    const entityAddr = await resolveRenderWareActiveEntity(adapter, {
      ...config,
      inVehicleFlagMask: config.inVehicleFlagMask ?? 0x01
    });
    if (!entityAddr) {
      return null;
    }

    const matOffset = hasHexOffset(config.matrixPointerOffset)
      ? parseHex(config.matrixPointerOffset)
      : 0x14;
    const matrixAddr = await adapter.readUint32((entityAddr + matOffset) >>> 0);

    if (isValidPs2Pointer(matrixAddr)) {
      return readRenderWareMatrix(adapter, matrixAddr, config);
    }

    // Fallback CSimpleTransform (entity + 0x04, +0x08, +0x0C, heading +0x10)
    const fxOff = hasHexOffset(config.fallbackPosOffsetX) ? parseHex(config.fallbackPosOffsetX) : 0x04;
    const fyOff = hasHexOffset(config.fallbackPosOffsetY) ? parseHex(config.fallbackPosOffsetY) : 0x08;
    const fzOff = hasHexOffset(config.fallbackPosOffsetZ) ? parseHex(config.fallbackPosOffsetZ) : 0x0c;
    const faOff = hasHexOffset(config.fallbackAngleOffset) ? parseHex(config.fallbackAngleOffset) : 0x10;

    const [x, y, z, heading] = await Promise.all([
      adapter.readFloat32((entityAddr + fxOff) >>> 0),
      adapter.readFloat32((entityAddr + fyOff) >>> 0),
      adapter.readFloat32((entityAddr + fzOff) >>> 0),
      adapter.readFloat32((entityAddr + faOff) >>> 0)
    ]);

    if (x === null || y === null || !Number.isFinite(x) || !Number.isFinite(y)) {
      return null;
    }

    return {
      x,
      y,
      z: z !== null && Number.isFinite(z) ? z : undefined,
      angle: heading !== null && Number.isFinite(heading) ? -heading : undefined
    };
  }
}

