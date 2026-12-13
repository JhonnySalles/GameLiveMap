import { EmulatorAdapter } from '../adapters/base';
import { GameTelemetryResolver, MemoryPollConfig, ResolvedTelemetry } from './base-resolver';
import { hasHexOffset, isValidPs2Pointer, parseHex, readRenderWareMatrix } from './shared-memory.utils';

const VCS_DIRECT_VEHICLE_STATES = new Set<number>([50, 51, 55, 57, 58, 60, 63, 69]);

/**
 * Módulo especializado para GTA Vice City Stories (Engine Rockstar Leeds PS2 — SLUS_215.90 v1.00 NTSC-U).
 * Reproduz fielmente FindPlayerCoors (0x0024a150) + IsPedInVehicle (0x00219d50 -> 0x00219cc0 + 0x003e9418):
 * - Veículo remoto (RC): *0x004E4914 (CPlayerInfo + 0x04)
 * - Pedestre base (CWorld::Players[0].m_pPed): *0x004E4910 (sizeof(CPlayerInfo) = 0x190)
 * - Ponteiro m_pMyVehicle em +(0x480); como pode reter o último veículo ao sair, valida a máquina de estados
 *   em +(0x8C4) (estados {50,51,55,57,58,60,63,69}, estado 65 com *(ped+0x8A4)==0x10 ou estados {16,22} nos assentos *(veh+0x388+i*4))
 * - Matriz inline na entidade ativa (+0x30/0x34/0x38 e vetor forward +0x10/0x14).
 */
export class GtaVcsRenderWareResolver implements GameTelemetryResolver {
  readonly id = 'gtavcs-renderware' as const;

  async resolve(adapter: EmulatorAdapter, config: MemoryPollConfig): Promise<ResolvedTelemetry | null> {
    const entityAddr = await this.resolveActiveEntity(adapter, config);
    if (!entityAddr) {
      return null;
    }
    return readRenderWareMatrix(adapter, entityAddr, config);
  }

  private async resolveActiveEntity(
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

    if (!config.isPointer) {
      return baseInput;
    }

    const pedPtr = await adapter.readUint32(baseInput);
    if (!isValidPs2Pointer(pedPtr)) {
      return null;
    }

    if (hasHexOffset(config.vehiclePointerOffset)) {
      const vehPtr = await adapter.readUint32(
        (pedPtr + parseHex(config.vehiclePointerOffset)) >>> 0
      );
      if (isValidPs2Pointer(vehPtr)) {
        const inVehicle = await this.isPedSeatedInVehicle(adapter, pedPtr, vehPtr, config);
        if (inVehicle) {
          return vehPtr;
        }
      }
    }

    return pedPtr;
  }

  private async isPedSeatedInVehicle(
    adapter: EmulatorAdapter,
    pedPtr: number,
    vehPtr: number,
    config: MemoryPollConfig
  ): Promise<boolean> {
    const stateOffset = hasHexOffset(config.inVehicleFlagOffset)
      ? parseHex(config.inVehicleFlagOffset)
      : 0x8c4;
    const rawState = await adapter.readUint32((pedPtr + stateOffset) >>> 0);
    if (rawState === null) {
      return false;
    }

    const state = rawState | 0;
    if (VCS_DIRECT_VEHICLE_STATES.has(state)) {
      return true;
    }

    if (state === 65) {
      const subState = await adapter.readUint32((pedPtr + 0x8a4) >>> 0);
      return subState === 0x10;
    }

    if (state === 16 || state === 22) {
      const maxSeatsBuf = await adapter.readBytes((vehPtr + 0x235) >>> 0, 1);
      const seatCount = maxSeatsBuf && maxSeatsBuf.length > 0 ? Math.min(maxSeatsBuf[0], 16) : 0;
      for (let i = 0; i < seatCount; i++) {
        const occupant = await adapter.readUint32((vehPtr + 0x388 + i * 4) >>> 0);
        if (occupant !== null && occupant >>> 0 === pedPtr >>> 0) {
          return true;
        }
      }
    }

    return false;
  }
}

