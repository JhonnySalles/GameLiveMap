import { EmulatorAdapter } from '../adapters/base';
import { GameTelemetryResolver, MemoryPollConfig, ResolvedTelemetry } from './base-resolver';
import { hasHexOffset, parseHex } from './shared-memory.utils';

/** GTA 2 (DMA Design) fixed-point: world block = raw_int32 / 16384 (0..256 per district). */
export const GTA2_FIXED_POINT_SCALE = 16384;

/** PC/PS1 ped layout: coords at +0x1AC relative to ped base (same delta as health 0x216−0x1AC). */
const PED_COORDS_OFFSET = 0x1ac;
/** Pointer to sprite / draw object on ped. */
const PED_SPRITE_PTR_OFFSET = 0x168;
/** PS1 sprite heading: uint16 degrees × 4 (PC docs used +0x40; NTSC-U validates at +0x2C). */
const SPRITE_ANGLE_OFFSET = 0x2c;

/**
 * Resolver para Grand Theft Auto 2 (PS1): posição int32 em ponto fixo 1/16384,
 * endereço direto (cluster de HUD/player próximo da vida Gameshark `0x00145A9A`),
 * heading via `*(ped + 0x168) + 0x2C` (uint16 graus×4).
 */
export class Gta2Ps1Resolver implements GameTelemetryResolver {
  readonly id = 'gta2-ps1' as const;

  async resolve(adapter: EmulatorAdapter, config: MemoryPollConfig): Promise<ResolvedTelemetry | null> {
    const baseInput = parseHex(config.addressHex);
    if (baseInput <= 0) {
      return null;
    }

    let targetAddr = baseInput;
    if (config.isPointer) {
      const deref = await adapter.readUint32(baseInput);
      if (!deref) {
        return null;
      }
      targetAddr = deref & 0x00ffffff;
    }

    const xAddr = (targetAddr + parseHex(config.offsetX)) >>> 0;
    const yAddr = (targetAddr + parseHex(config.offsetY)) >>> 0;
    const zAddr = (targetAddr + parseHex(config.offsetZ)) >>> 0;

    const [rawX, rawY, rawZ] = await Promise.all([
      adapter.readInt32(xAddr),
      adapter.readInt32(yAddr),
      adapter.readInt32(zAddr)
    ]);

    if (rawX === null || rawY === null || !Number.isFinite(rawX) || !Number.isFinite(rawY)) {
      return null;
    }

    const x = rawX / GTA2_FIXED_POINT_SCALE;
    const y = rawY / GTA2_FIXED_POINT_SCALE;
    const z =
      rawZ !== null && Number.isFinite(rawZ) ? rawZ / GTA2_FIXED_POINT_SCALE : undefined;

    const angle = await this.readHeading(adapter, targetAddr, config);

    return { x, y, z, angle };
  }

  private async readHeading(
    adapter: EmulatorAdapter,
    coordsAddr: number,
    config: MemoryPollConfig
  ): Promise<number | undefined> {
    // ped → sprite → uint16 degrees×4 (validated live on SLUS-00789).
    // `offsetAngle` is relative to the sprite (default +0x2C), not the coords cluster.
    const pedAddr = (coordsAddr - PED_COORDS_OFFSET) >>> 0;
    const spriteRaw = await adapter.readUint32((pedAddr + PED_SPRITE_PTR_OFFSET) >>> 0);
    if (!spriteRaw) {
      return undefined;
    }
    const spriteAddr = spriteRaw & 0x00ffffff;
    if (spriteAddr < 0x10000 || spriteAddr >= 0x200000) {
      return undefined;
    }
    const angleOff = hasHexOffset(config.offsetAngle)
      ? parseHex(config.offsetAngle)
      : SPRITE_ANGLE_OFFSET;
    const buf = await adapter.readBytes((spriteAddr + angleOff) >>> 0, 2);
    return this.deg4ToRadians(buf);
  }

  private deg4ToRadians(buf: Buffer | null): number | undefined {
    if (!buf || buf.length < 2) {
      return undefined;
    }
    const deg4 = buf.readUInt16LE(0);
    // 0 is valid north; max facing is 359° → 1436 in ×4 units (allow full 1440).
    if (deg4 > 360 * 4) {
      return undefined;
    }
    const deg = deg4 / 4;
    // GTA2 map CRS flips world Y vs screen: L/R match atan2, but N/S appear inverted
    // unless we reflect over the east-west axis → CSS angle = π - θ (keeps E/W, flips N/S).
    return Math.PI - (deg * Math.PI) / 180;
  }
}
