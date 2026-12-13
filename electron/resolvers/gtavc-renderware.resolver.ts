import { EmulatorAdapter } from '../adapters/base';
import { GameTelemetryResolver, MemoryPollConfig, ResolvedTelemetry } from './base-resolver';
import { readRenderWareMatrix, resolveRenderWareActiveEntity } from './shared-memory.utils';

/**
 * Módulo especializado para GTA Vice City (RenderWare 3.4 PS2 onde CPlaceable embute CMatrix inline).
 * Cadeia validada em SLUS_205.52 (v3.00 NTSC-U):
 * - Veículo remoto (RC Bandit / RC Baron / RC Raider): *0x005D13C4
 * - Pedestre base (CWorld::Players[0].m_pPed): *0x005D13C0 -> redireciona para *(ped + 0x3BC) quando *(ped + 0x3C0) != 0
 * - Matriz inline na própria entidade (+0x30/0x34/0x38 e vetor forward +0x10/0x14).
 */
export class GtaVcRenderWareResolver implements GameTelemetryResolver {
  readonly id = 'gtavc-renderware' as const;

  async resolve(adapter: EmulatorAdapter, config: MemoryPollConfig): Promise<ResolvedTelemetry | null> {
    const entityAddr = await resolveRenderWareActiveEntity(adapter, {
      ...config,
      inVehicleFlagMask: config.inVehicleFlagMask ?? 0xff
    });
    if (!entityAddr) {
      return null;
    }
    return readRenderWareMatrix(adapter, entityAddr, config);
  }
}

