import * as dgram from 'dgram';
import { AdapterStatus, EmulatorAdapter } from './base';

export class RetroArchUdpAdapter implements EmulatorAdapter {
  readonly kind = 'retroarch' as const;
  private socket: dgram.Socket | null = null;
  private host = '127.0.0.1';
  private port = 55355;
  private queue: Promise<unknown> = Promise.resolve();

  async connect(host: string, port: number): Promise<AdapterStatus> {
    await this.disconnect();
    this.host = host;
    this.port = port;
    this.socket = dgram.createSocket('udp4');

    const statusResp = await this.sendCommand('GET_STATUS');
    if (!statusResp) {
      return {
        connected: false,
        memoryValid: false,
        emulator: 'retroarch',
        warning:
          'Sem resposta do RetroArch na porta UDP. Verifique se o RetroArch está aberto e se network_cmd_enable = "true" está ativo no retroarch.cfg.'
      };
    }

    const parsed = this.parseStatus(statusResp);
    // PCSX-ReARMed / PS1 often reject probe at 0x0 while gameplay RAM (0x10000+) works.
    const memoryValid = await this.probeReadableMemory();
    if (!memoryValid) {
      return {
        connected: true,
        memoryValid: false,
        emulator: 'retroarch',
        gameId: parsed.gameId,
        gameTitle: parsed.gameTitle,
        gameHash: parsed.gameHash,
        warning:
          'RetroArch conectado, mas READ_CORE_MEMORY retornou erro/-1. Carregue um jogo com um core compatível com leitura de memória.'
      };
    }

    return {
      connected: true,
      memoryValid: true,
      emulator: 'retroarch',
      gameId: parsed.gameId,
      gameTitle: parsed.gameTitle,
      gameHash: parsed.gameHash
    };
  }

  private async probeReadableMemory(): Promise<boolean> {
    const probeAddrs = [0x00010000, 0x00080000, 0x00100000, 0x00000000];
    for (const addr of probeAddrs) {
      const buf = await this.readBytes(addr, 4);
      if (buf) {
        return true;
      }
    }
    return false;
  }

  async disconnect(): Promise<void> {
    if (this.socket) {
      try {
        this.socket.close();
      } catch {
        // Ignora erro ao fechar
      }
      this.socket = null;
    }
  }

  private parseStatus(raw: string): { gameId?: string; gameTitle?: string; gameHash?: string } {
    // PS2: GET_STATUS PLAYING PlayStation 2,SLUS-20062,crc32=5e115fb6
    // PS1: GET_STATUS PLAYING playstation,Grand Theft Auto 2 [USA] [PS1],crc32=f816b39f
    //      or: playstation,SLUS-00789,crc32=f816b39f
    const trimmed = raw.trim();
    const parts = trimmed
      .split(' ')
      .slice(2)
      .join(' ')
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean);
    const crcPart = parts.find((p) => p.toLowerCase().includes('crc32='));
    const gameHash = crcPart ? crcPart.replace(/.*crc32=/i, '').trim().toLowerCase() : undefined;
    const serialRe = /^[A-Z]{4}-\d{5}$/i;
    const serialField = parts.find((p) => serialRe.test(p));
    const contentFields = parts.filter((p) => !p.toLowerCase().includes('crc32='));
    // Skip platform token (playstation / "PlayStation 2") when looking for title
    const titleCandidate = contentFields.find((p) => !/^playstation/i.test(p) && !serialRe.test(p));
    const gameTitle = titleCandidate || (serialField ? undefined : contentFields[1]) || contentFields[0];
    const gameId = serialField || gameTitle || gameHash;
    return { gameId, gameTitle: gameTitle || serialField, gameHash };
  }

  private sendCommand(command: string, timeoutMs = 1200): Promise<string | null> {
    const task = this.queue.then(
      () =>
        new Promise<string | null>((resolve) => {
          if (!this.socket) {
            resolve(null);
            return;
          }
          const sock = this.socket;
          let settled = false;

          const timer = setTimeout(() => {
            if (!settled) {
              settled = true;
              sock.removeListener('message', onMsg);
              resolve(null);
            }
          }, timeoutMs);

          const onMsg = (msg: Buffer) => {
            if (!settled) {
              settled = true;
              clearTimeout(timer);
              sock.removeListener('message', onMsg);
              resolve(msg.toString('utf8'));
            }
          };

          sock.on('message', onMsg);
          const buf = Buffer.from(`${command}\n`, 'utf8');
          sock.send(buf, this.port, this.host, (err) => {
            if (err && !settled) {
              settled = true;
              clearTimeout(timer);
              sock.removeListener('message', onMsg);
              resolve(null);
            }
          });
        })
    );
    this.queue = task.catch(() => null);
    return task;
  }

  async readBytes(address: number, length: number): Promise<Buffer | null> {
    const hexAddr = (address >>> 0).toString(16).toUpperCase().padStart(8, '0');
    const resp = await this.sendCommand(`READ_CORE_MEMORY ${hexAddr} ${length}`);
    if (!resp) {
      return null;
    }
    const tokens = resp.trim().split(/\s+/);
    if (tokens.length < 3 || tokens[2] === '-1') {
      return null;
    }
    const byteTokens = tokens.slice(2, 2 + length);
    if (byteTokens.length < length) {
      return null;
    }
    const out = Buffer.allocUnsafe(length);
    for (let i = 0; i < length; i++) {
      const val = parseInt(byteTokens[i], 16);
      if (Number.isNaN(val)) {
        return null;
      }
      out.writeUInt8(val & 0xff, i);
    }
    return out;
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
}

