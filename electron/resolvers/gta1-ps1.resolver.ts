import { EmulatorAdapter } from '../adapters/base';
import { GameTelemetryResolver, MemoryPollConfig, ResolvedTelemetry } from './base-resolver';
import { hasHexOffset, parseHex } from './shared-memory.utils';

/** GTA 1 (DMA Design) pixel coords: world block = raw_int32 / 64 (0..255 per city). */
export const GTA1_PIXEL_SCALE = 64;

/** Min block delta before deriving heading from movement (≈1 game pixel). */
const MOTION_EPS = 1 / GTA1_PIXEL_SCALE;

/**
 * Resolver para Grand Theft Auto 1 (PS1): posição int32 em pixels (÷64 → blocos),
 * endereço direto no cluster HUD (`0x0002C304`, perto da armadura Gameshark `0x0002C438`).
 * Heading: `offsetAngle` (uint16 graus ou graus×4) se configurado; senão deriva de Δposição
 * (com `π − θ` para CRS de mapa com Y espelhado, como no GTA 2).
 */
export class Gta1Ps1Resolver implements GameTelemetryResolver {
  readonly id = 'gta1-ps1' as const;

  private lastX: number | null = null;
  private lastY: number | null = null;
  private lastAngle: number | undefined;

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

    const x = rawX / GTA1_PIXEL_SCALE;
    const y = rawY / GTA1_PIXEL_SCALE;
    const z =
      rawZ !== null && Number.isFinite(rawZ) ? rawZ / GTA1_PIXEL_SCALE : undefined;

    let angle = await this.readConfiguredHeading(adapter, targetAddr, config);
    if (angle === undefined) {
      angle = this.headingFromMotion(x, y);
    } else {
      this.lastX = x;
      this.lastY = y;
      this.lastAngle = angle;
    }

    return { x, y, z, angle };
  }

  private async readConfiguredHeading(
    adapter: EmulatorAdapter,
    coordsAddr: number,
    config: MemoryPollConfig
  ): Promise<number | undefined> {
    if (!hasHexOffset(config.offsetAngle)) {
      return undefined;
    }
    const buf = await adapter.readBytes((coordsAddr + parseHex(config.offsetAngle)) >>> 0, 2);
    if (!buf || buf.length < 2) {
      return undefined;
    }
    const raw = buf.readUInt16LE(0);
    let deg: number;
    if (raw <= 360) {
      deg = raw;
    } else if (raw <= 360 * 4) {
      deg = raw / 4;
    } else if (raw <= 1024) {
      deg = (raw * 360) / 1024;
    } else {
      return undefined;
    }
    // Same map Y flip correction as GTA 2 PS1.
    return Math.PI - (deg * Math.PI) / 180;
  }

  private headingFromMotion(x: number, y: number): number | undefined {
    if (this.lastX !== null && this.lastY !== null) {
      const dx = x - this.lastX;
      const dy = y - this.lastY;
      if (Math.abs(dx) + Math.abs(dy) >= MOTION_EPS) {
        // CSS clockwise from north: atan2(+dx, +dy), then π−θ for flipped map Y.
        this.lastAngle = Math.PI - Math.atan2(dx, dy);
      }
    }
    this.lastX = x;
    this.lastY = y;
    return this.lastAngle;
  }
}
