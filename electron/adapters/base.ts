export interface AdapterStatus {
  connected: boolean;
  memoryValid: boolean;
  warning?: string;
  emulator: 'pcsx2' | 'retroarch' | 'none';
  gameId?: string;
  gameTitle?: string;
  gameHash?: string;
  gameVersion?: string;
}

export interface EmulatorAdapter {
  readonly kind: 'pcsx2' | 'retroarch';
  connect(host: string, port: number): Promise<AdapterStatus>;
  disconnect(): Promise<void>;
  readBytes(address: number, length: number): Promise<Buffer | null>;
  readUint32(address: number): Promise<number | null>;
  readInt32(address: number): Promise<number | null>;
  readFloat32(address: number): Promise<number | null>;
  readAddressesFloat32?(addresses: number[]): Promise<(number | null)[]>;
}

