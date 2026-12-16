import { EmulatorAdapter } from '../adapters/base';

export type TelemetryResolverType =
  | 'generic'
  | 'gta1-ps1'
  | 'gta2-ps1'
  | 'gta3-renderware'
  | 'gtavc-renderware'
  | 'gtalcs-renderware'
  | 'gtavcs-renderware'
  | 'gtasa-renderware';

export interface MemoryPollConfig {
  resolverType?: TelemetryResolverType;
  addressHex: string;
  isPointer: boolean;
  matrixPointerOffset?: string;
  offsetX: string;
  offsetY: string;
  offsetZ: string;
  offsetAngle?: string;
  offsetForwardX?: string;
  offsetForwardY?: string;
  fallbackPosOffsetX?: string;
  fallbackPosOffsetY?: string;
  fallbackPosOffsetZ?: string;
  fallbackAngleOffset?: string;
  inVehicleFlagOffset?: string;
  inVehicleFlagMask?: number;
  vehiclePointerOffset?: string;
  remotePointerAddressHex?: string;
  dataType: 'float32' | 'int32';
  pollIntervalMs: number;
}

export interface ResolvedTelemetry {
  x: number;
  y: number;
  z?: number;
  angle?: number;
}

export interface GameTelemetryResolver {
  readonly id: TelemetryResolverType;
  resolve(adapter: EmulatorAdapter, config: MemoryPollConfig): Promise<ResolvedTelemetry | null>;
}

