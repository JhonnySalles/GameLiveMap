import { EmulatorAdapter } from '../adapters/base';
import { MemoryPollConfig, ResolvedTelemetry } from './base-resolver';

export function parseHex(hexStr: string | undefined): number {
  if (!hexStr) {
    return 0;
  }
  const clean = hexStr.trim();
  if (!clean) {
    return 0;
  }
  const n = parseInt(clean, clean.toLowerCase().startsWith('0x') ? 16 : 10);
  return Number.isNaN(n) ? 0 : n;
}

export function hasHexOffset(hexStr: string | undefined): boolean {
  return Boolean(hexStr && hexStr.trim().length > 0);
}

export function isValidPs2Pointer(addr: number | null | undefined): addr is number {
  return typeof addr === 'number' && addr >= 0x00100000 && addr < 0x02000000;
}

export async function readMaskedFlag(
  adapter: EmulatorAdapter,
  baseAddr: number,
  offsetHex: string | undefined,
  mask = 0xff
): Promise<boolean> {
  if (!hasHexOffset(offsetHex)) {
    return true;
  }
  const flagAddr = (baseAddr + parseHex(offsetHex)) >>> 0;
  const buf = await adapter.readBytes(flagAddr, 1);
  if (!buf || buf.length === 0) {
    return false;
  }
  const effectiveMask = typeof mask === 'number' && mask > 0 ? mask & 0xff : 0xff;
  return (buf[0] & effectiveMask) !== 0;
}

/**
 * Resolve a entidade ativa do jogador na família RenderWare PS2 (a pé, veículo atual ou veículo remoto/RC).
 */
export async function resolveRenderWareActiveEntity(
  adapter: EmulatorAdapter,
  config: MemoryPollConfig
): Promise<number | null> {
  if (hasHexOffset(config.remotePointerAddressHex)) {
    const remotePtrAddr = parseHex(config.remotePointerAddressHex);
    if (remotePtrAddr > 0) {
      const remoteEntity = await adapter.readUint32(remotePtrAddr);
      if (isValidPs2Pointer(remoteEntity)) {
        return remoteEntity;
      }
    }
  }

  const baseInput = parseHex(config.addressHex);
  if (baseInput <= 0) {
    return null;
  }

  let entityAddr = baseInput;
  if (config.isPointer) {
    const pedPtr = await adapter.readUint32(baseInput);
    if (!isValidPs2Pointer(pedPtr)) {
      return null;
    }
    entityAddr = pedPtr;

    if (hasHexOffset(config.vehiclePointerOffset)) {
      const inVeh = await readMaskedFlag(
        adapter,
        entityAddr,
        config.inVehicleFlagOffset,
        config.inVehicleFlagMask ?? 0xff
      );
      if (inVeh) {
        const vehPtr = await adapter.readUint32(
          (entityAddr + parseHex(config.vehiclePointerOffset)) >>> 0
        );
        if (isValidPs2Pointer(vehPtr)) {
          entityAddr = vehPtr;
        }
      }
    }
  }

  return entityAddr;
}

async function readScalar(
  adapter: EmulatorAdapter,
  address: number,
  dataType: MemoryPollConfig['dataType']
): Promise<number | null> {
  if (dataType === 'int32') {
    return adapter.readInt32(address);
  }
  return adapter.readFloat32(address);
}

/**
 * Lê posição (X, Y, Z) e ângulo (vetor forward ou ângulo escalar) a partir de um endereço-base
 * (CMatrix RenderWare em float32, ou campos int32 genéricos quando `dataType === 'int32'`).
 */
export async function readRenderWareMatrix(
  adapter: EmulatorAdapter,
  matrixAddr: number,
  config: MemoryPollConfig
): Promise<ResolvedTelemetry | null> {
  const dataType = config.dataType === 'int32' ? 'int32' : 'float32';
  const xAddr = (matrixAddr + parseHex(config.offsetX)) >>> 0;
  const yAddr = (matrixAddr + parseHex(config.offsetY)) >>> 0;
  const zAddr = (matrixAddr + parseHex(config.offsetZ)) >>> 0;

  const [x, y, z] = await Promise.all([
    readScalar(adapter, xAddr, dataType),
    readScalar(adapter, yAddr, dataType),
    readScalar(adapter, zAddr, dataType)
  ]);

  if (x === null || y === null || !Number.isFinite(x) || !Number.isFinite(y)) {
    return null;
  }

  let angle: number | undefined;
  if (hasHexOffset(config.offsetForwardX) && hasHexOffset(config.offsetForwardY)) {
    const [fx, fy] = await Promise.all([
      readScalar(adapter, (matrixAddr + parseHex(config.offsetForwardX)) >>> 0, dataType),
      readScalar(adapter, (matrixAddr + parseHex(config.offsetForwardY)) >>> 0, dataType)
    ]);
    if (
      fx !== null &&
      fy !== null &&
      Number.isFinite(fx) &&
      Number.isFinite(fy) &&
      (fx !== 0 || fy !== 0)
    ) {
      // Rotação horária (CSS rotate) a partir do Norte (+Y) para Leste (+X): atan2(+fx, fy)
      angle = Math.atan2(fx, fy);
    }
  } else if (hasHexOffset(config.offsetAngle)) {
    const rawAngle = await readScalar(
      adapter,
      (matrixAddr + parseHex(config.offsetAngle)) >>> 0,
      dataType
    );
    if (rawAngle !== null && Number.isFinite(rawAngle)) {
      angle = rawAngle;
    }
  }

  return {
    x,
    y,
    z: z !== null && Number.isFinite(z) ? z : undefined,
    angle
  };
}

