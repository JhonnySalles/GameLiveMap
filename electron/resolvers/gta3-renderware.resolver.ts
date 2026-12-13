import { EmulatorAdapter } from '../adapters/base';
import { GameTelemetryResolver, MemoryPollConfig, ResolvedTelemetry } from './base-resolver';
import { readRenderWareMatrix, resolveRenderWareActiveEntity } from './shared-memory.utils';

/**
 * Módulo especializado para GTA III (e jogos RenderWare 3.1/3.3 onde CPlaceable embute CMatrix inline).
 * Mantém 100% da cadeia validada em SLUS_200.62:
 * - Veículo remoto: *0x00510384
 * - Pedestre base: *0x00510380 -> redireciona para *(ped + 0x354) quando *(ped + 0x358) != 0
 * - Matriz inline na própria entidade (+0x30/0x34/0x38 e vetor forward +0x10/0x14).
 */
export class Gta3RenderWareResolver implements GameTelemetryResolver {
  readonly id = 'gta3-renderware' as const;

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

