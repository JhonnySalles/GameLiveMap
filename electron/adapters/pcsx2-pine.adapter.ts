import * as net from 'net';
import { AdapterStatus, EmulatorAdapter } from './base';

const IPC_OK = 0x00;
const MSG_READ8 = 0x00;
const MSG_READ32 = 0x02;
const MSG_VERSION = 0x08;
const MSG_TITLE = 0x0b;
const MSG_ID = 0x0c;
const MSG_UUID = 0x0d;
const MSG_GAME_VERSION = 0x0e;

export class Pcsx2PineAdapter implements EmulatorAdapter {
  readonly kind = 'pcsx2' as const;
  private socket: net.Socket | null = null;
  private rxBuffer: Buffer = Buffer.alloc(0);
  private pendingResolve: ((buf: Buffer) => void) | null = null;
  private pendingReject: ((err: Error) => void) | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  async connect(host: string, port: number): Promise<AdapterStatus> {
    await this.disconnect();

    const hostsToTry =
      host === '127.0.0.1' || host === 'localhost' ? [host, '::1'] : [host];

    let connected = false;
    for (const targetHost of hostsToTry) {
      try {
        await this.openSocket(targetHost, port);
        connected = true;
        break;
      } catch {
        // Tenta próximo endereço (ex: ::1)
      }
    }

    if (!connected) {
      return {
        connected: false,
        memoryValid: false,
        emulator: 'pcsx2',
        warning:
          `Não foi possível conectar ao PCSX2 (PINE) em ${host}:${port}. Verifique se o emulador está aberto e se "Enable PINE (IPC)" está ativado em Configurações > Avançado.`
      };
    }

    try {
      const gameTitle = await this.readStringCommand(MSG_TITLE);
      const gameId = await this.readStringCommand(MSG_ID);
      const gameHash = await this.readStringCommand(MSG_UUID);
      const gameVersion = await this.readStringCommand(MSG_GAME_VERSION);
      const testRead = await this.readBytes(0x00000000, 4);

      if (!testRead) {
        await this.disconnect();
        return {
          connected: true,
          memoryValid: false,
          emulator: 'pcsx2',
          gameId: gameId || undefined,
          gameTitle: gameTitle || undefined,
          gameHash: gameHash ? gameHash.toLowerCase() : undefined,
          gameVersion: gameVersion || undefined,
          warning:
            'PCSX2 conectado, mas a leitura de memória falhou. Verifique se há um jogo em execução.'
        };
      }

      return {
        connected: true,
        memoryValid: true,
        emulator: 'pcsx2',
        gameId: gameId || undefined,
        gameTitle: gameTitle || undefined,
        gameHash: gameHash ? gameHash.toLowerCase() : undefined,
        gameVersion: gameVersion || undefined
      };
    } catch (err) {
      await this.disconnect();
      const reason = err instanceof Error ? err.message : 'sem resposta';
      return {
        connected: true,
        memoryValid: false,
        emulator: 'pcsx2',
        warning:
          `Conectado à porta ${port} do PCSX2, mas o protocolo PINE não respondeu (${reason}). Verifique se há um jogo em execução (não pausado) ou reinicie o PCSX2 para liberar conexões antigas.`
      };
    }
  }

  async disconnect(): Promise<void> {
    if (this.socket) {
      this.socket.destroy();
      this.socket = null;
    }
    this.rxBuffer = Buffer.alloc(0);
    if (this.pendingReject) {
      this.pendingReject(new Error('Desconectado'));
      this.pendingResolve = null;
      this.pendingReject = null;
    }
  }

  private openSocket(host: string, port: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const sock = new net.Socket();
      sock.setTimeout(2500);

      const onError = (err: Error) => {
        sock.destroy();
        reject(err);
      };

      sock.once('error', onError);
      sock.once('timeout', () => onError(new Error('Timeout de conexão PINE')));

      sock.connect(port, host, () => {
        sock.removeListener('error', onError);
        sock.setTimeout(0);
        sock.setNoDelay(true);
        this.socket = sock;

        sock.on('data', (chunk: Buffer) => {
          this.rxBuffer = Buffer.concat([this.rxBuffer, chunk]);
          this.tryFlushReply();
        });

        sock.on('close', () => {
          this.socket = null;
          if (this.pendingReject) {
            this.pendingReject(new Error('Conexão PINE encerrada'));
            this.pendingResolve = null;
            this.pendingReject = null;
          }
        });

        resolve();
      });
    });
  }

  private tryFlushReply(): void {
    if (!this.pendingResolve || this.rxBuffer.length < 4) {
      return;
    }
    const replySize = this.rxBuffer.readUInt32LE(0);
    if (this.rxBuffer.length < replySize) {
      return;
    }
    const frame = this.rxBuffer.subarray(0, replySize);
    this.rxBuffer = this.rxBuffer.subarray(replySize);
    const resolve = this.pendingResolve;
    this.pendingResolve = null;
    this.pendingReject = null;
    resolve(frame);
  }

  private sendPacket(payload: Buffer): Promise<Buffer> {
    const task = this.queue.then(
      () =>
        new Promise<Buffer>((resolve, reject) => {
          if (!this.socket || this.socket.destroyed) {
            reject(new Error('Socket PINE não conectado'));
            return;
          }
          const packet = Buffer.allocUnsafe(4 + payload.length);
          packet.writeUInt32LE(packet.length, 0);
          payload.copy(packet, 4);

          const timer = setTimeout(() => {
            if (this.pendingReject) {
              this.pendingReject(new Error('Timeout de resposta PINE'));
              this.pendingResolve = null;
              this.pendingReject = null;
            }
          }, 2000);

          this.pendingResolve = (buf) => {
            clearTimeout(timer);
            resolve(buf);
          };
          this.pendingReject = (err) => {
            clearTimeout(timer);
            reject(err);
          };

          this.socket.write(packet);
        })
    );
    this.queue = task.catch(() => undefined);
    return task;
  }

  private async readStringCommand(opcode: number): Promise<string> {
    const reply = await this.sendPacket(Buffer.from([opcode]));
    if (reply.length < 9 || reply.readUInt8(4) !== IPC_OK) {
      return '';
    }
    const strLen = reply.readUInt32LE(5);
    if (9 + strLen > reply.length) {
      return '';
    }
    return reply.subarray(9, 9 + strLen).toString('utf8').replace(/\0+$/, '').trim();
  }

  async readBytes(address: number, length: number): Promise<Buffer | null> {
    if (length <= 0) {
      return Buffer.alloc(0);
    }

    // Batch de MsgRead32 para múltiplos de 4 bytes, ou MsgRead8 para tamanhos menores
    if (length % 4 === 0) {
      const count = length / 4;
      const payload = Buffer.allocUnsafe(count * 5);
      for (let i = 0; i < count; i++) {
        payload.writeUInt8(MSG_READ32, i * 5);
        payload.writeUInt32LE((address + i * 4) >>> 0, i * 5 + 1);
      }
      try {
        const reply = await this.sendPacket(payload);
        if (reply.length < 5 + length || reply.readUInt8(4) !== IPC_OK) {
          return null;
        }
        return Buffer.from(reply.subarray(5, 5 + length));
      } catch {
        return null;
      }
    }

    const payload = Buffer.allocUnsafe(length * 5);
    for (let i = 0; i < length; i++) {
      payload.writeUInt8(MSG_READ8, i * 5);
      payload.writeUInt32LE((address + i) >>> 0, i * 5 + 1);
    }
    try {
      const reply = await this.sendPacket(payload);
      if (reply.length < 5 + length || reply.readUInt8(4) !== IPC_OK) {
        return null;
      }
      return Buffer.from(reply.subarray(5, 5 + length));
    } catch {
      return null;
    }
  }

  async readUint32(address: number): Promise<number | null> {
    const buf = await this.readBytes(address, 4);
    return buf ? buf.readUInt32LE(0) : null;
  }

  async readInt32(address: number): Promise<number | null> {
    const buf = await this.readBytes(address, 4);
    return buf ? buf.readInt32LE(0) : null;
  }

  async readFloat32(address: number): Promise<number | null> {
    const buf = await this.readBytes(address, 4);
    return buf ? buf.readFloatLE(0) : null;
  }

  async readAddressesFloat32(addresses: number[]): Promise<(number | null)[]> {
    if (addresses.length === 0) {
      return [];
    }
    const BATCH = 512;
    const out: (number | null)[] = new Array(addresses.length).fill(null);

    for (let start = 0; start < addresses.length; start += BATCH) {
      const slice = addresses.slice(start, start + BATCH);
      const payload = Buffer.allocUnsafe(slice.length * 5);
      for (let i = 0; i < slice.length; i++) {
        payload.writeUInt8(MSG_READ32, i * 5);
        payload.writeUInt32LE(slice[i] >>> 0, i * 5 + 1);
      }
      try {
        const reply = await this.sendPacket(payload);
        if (reply.length >= 5 + slice.length * 4 && reply.readUInt8(4) === IPC_OK) {
          for (let i = 0; i < slice.length; i++) {
            out[start + i] = reply.readFloatLE(5 + i * 4);
          }
        }
      } catch {
        // Mantém null para o lote em caso de erro
      }
    }
    return out;
  }

  async getVersion(): Promise<string> {
    return this.readStringCommand(MSG_VERSION);
  }
}

