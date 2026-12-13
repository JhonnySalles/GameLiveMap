import { EmulatorAdapter } from '../adapters/base';
import { GameTelemetryResolver, MemoryPollConfig, ResolvedTelemetry } from './base-resolver';
import { hasHexOffset, parseHex, readRenderWareMatrix } from './shared-memory.utils';

/**
 * Resolver genérico para qualquer jogo (endereço direto ou ponteiro estático simples de 1 nível,
 * com suporte opcional a um segundo nível via matrixPointerOffset).
 */
export class GenericPointerResolver implements GameTelemetryResolver {
  readonly id = 'generic' as const;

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
      targetAddr = deref;
    }

    if (hasHexOffset(config.matrixPointerOffset)) {
      const secondLevel = await adapter.readUint32(
        (targetAddr + parseHex(config.matrixPointerOffset)) >>> 0
      );
      if (!secondLevel) {
        return null;
      }
      targetAddr = secondLevel;
    }

    return readRenderWareMatrix(adapter, targetAddr, config);
  }
}

