import { GameTelemetryResolver, MemoryPollConfig } from './base-resolver';
import { GenericPointerResolver } from './generic-pointer.resolver';
import { Gta1Ps1Resolver } from './gta1-ps1.resolver';
import { Gta2Ps1Resolver } from './gta2-ps1.resolver';
import { Gta3RenderWareResolver } from './gta3-renderware.resolver';
import { GtaLcsRenderWareResolver } from './gtalcs-renderware.resolver';
import { GtaSaRenderWareResolver } from './gtasa-renderware.resolver';
import { GtaVcRenderWareResolver } from './gtavc-renderware.resolver';
import { GtaVcsRenderWareResolver } from './gtavcs-renderware.resolver';
import { hasHexOffset } from './shared-memory.utils';

const genericResolver = new GenericPointerResolver();
const gta1Resolver = new Gta1Ps1Resolver();
const gta2Resolver = new Gta2Ps1Resolver();
const gta3Resolver = new Gta3RenderWareResolver();
const gtaVcResolver = new GtaVcRenderWareResolver();
const gtaLcsResolver = new GtaLcsRenderWareResolver();
const gtaVcsResolver = new GtaVcsRenderWareResolver();
const gtaSaResolver = new GtaSaRenderWareResolver();

const REGISTRY: Record<string, GameTelemetryResolver> = {
  generic: genericResolver,
  'gta1-ps1': gta1Resolver,
  'gta2-ps1': gta2Resolver,
  'gta3-renderware': gta3Resolver,
  'gtavc-renderware': gtaVcResolver,
  'gtalcs-renderware': gtaLcsResolver,
  'gtavcs-renderware': gtaVcsResolver,
  'gtasa-renderware': gtaSaResolver
};

/**
 * Seleciona o módulo resolver explícito ou infere automaticamente para manter retrocompatibilidade
 * com perfis/presets salvos antes da introdução de `resolverType`.
 */
export function selectTelemetryResolver(config: MemoryPollConfig): GameTelemetryResolver {
  if (config.resolverType && REGISTRY[config.resolverType]) {
    return REGISTRY[config.resolverType];
  }
  const addrNorm = (config.addressHex || '').trim().toLowerCase();
  if (
    addrNorm === '0x0002c304' ||
    addrNorm === '0x2c304' ||
    (config.dataType === 'int32' && addrNorm.includes('2c30'))
  ) {
    return gta1Resolver;
  }
  if (
    addrNorm === '0x00145a30' ||
    addrNorm === '0x145a30' ||
    (config.dataType === 'int32' && addrNorm.includes('145a'))
  ) {
    return gta2Resolver;
  }
  if (hasHexOffset(config.matrixPointerOffset) && hasHexOffset(config.vehiclePointerOffset)) {
    return gtaSaResolver;
  }
  const vehNorm = (config.vehiclePointerOffset || '').trim().toLowerCase();
  const remoteNorm = (config.remotePointerAddressHex || '').trim().toLowerCase();
  if (
    addrNorm === '0x004e4910' ||
    addrNorm === '0x4e4910' ||
    remoteNorm === '0x004e4914' ||
    remoteNorm === '0x4e4914' ||
    vehNorm === '0x480' ||
    vehNorm === '0x0480'
  ) {
    return gtaVcsResolver;
  }
  if (
    addrNorm === '0x00409040' ||
    addrNorm === '0x409040' ||
    remoteNorm === '0x00409044' ||
    remoteNorm === '0x409044' ||
    vehNorm === '0x534' ||
    vehNorm === '0x0534'
  ) {
    return gtaLcsResolver;
  }
  if (
    addrNorm === '0x005d13c0' ||
    addrNorm === '0x5d13c0' ||
    remoteNorm === '0x005d13c4' ||
    remoteNorm === '0x5d13c4' ||
    vehNorm === '0x3bc' ||
    vehNorm === '0x03bc'
  ) {
    return gtaVcResolver;
  }
  if (hasHexOffset(config.vehiclePointerOffset) || hasHexOffset(config.remotePointerAddressHex)) {
    return gta3Resolver;
  }
  return genericResolver;
}

