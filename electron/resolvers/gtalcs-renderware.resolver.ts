import { EmulatorAdapter } from '../adapters/base';
import { GameTelemetryResolver, MemoryPollConfig, ResolvedTelemetry } from './base-resolver';
import { hasHexOffset, isValidPs2Pointer, parseHex, readRenderWareMatrix } from './shared-memory.utils';

/**
 * Módulo especializado para GTA Liberty City Stories (Engine Rockstar Leeds PS2 — SLES_541.35 v1.01).
 * Diferença em relação ao RenderWare clássico de GTA III / Vice City:
 * - Veículo remoto (RC): *0x00409044 (CPlayerInfo + 0x04)
 * - Pedestre base (CWorld::Players[0].m_pPed): *0x00409040 (sizeof(CPlayerInfo) = 0x190)
 * - Flag bInVehicle em +(0x538) é lida como palavra 32-bit (lw v0, 0x538(ped) em FindPlayerCoors 0x0010719c)
 * - Ponteiro m_pMyVehicle em +(0x534)
 * - Matriz inline na própria entidade (+0x30/0x34/0x38 e vetor forward +0x10/0x14).
 */
export class GtaLcsRenderWareResolver implements GameTelemetryResolver {
  readonly id = 'gtalcs-renderware' as const;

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

    let entityAddr = pedPtr;
    if (hasHexOffset(config.vehiclePointerOffset)) {
      let inVeh = true;
      if (hasHexOffset(config.inVehicleFlagOffset)) {
        const flagAddr = (entityAddr + parseHex(config.inVehicleFlagOffset)) >>> 0;
        const flagWord = await adapter.readUint32(flagAddr);
        if (flagWord === null) {
          inVeh = false;
        } else if (
          typeof config.inVehicleFlagMask === 'number' &&
          config.inVehicleFlagMask > 0 &&
          config.inVehicleFlagMask < 0xff
        ) {
          inVeh = (flagWord & config.inVehicleFlagMask) !== 0;
        } else {
          inVeh = flagWord !== 0;
        }
      }

      if (inVeh) {
        const vehPtr = await adapter.readUint32(
          (entityAddr + parseHex(config.vehiclePointerOffset)) >>> 0
        );
        if (isValidPs2Pointer(vehPtr)) {
          entityAddr = vehPtr;
        }
      }
    }

    return entityAddr;
  }
}

