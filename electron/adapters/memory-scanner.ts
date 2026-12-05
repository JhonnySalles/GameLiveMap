import { EmulatorAdapter } from './base';

export type ScanCondition = 'unknown' | 'exact' | 'changed' | 'unchanged' | 'increased' | 'decreased';

export interface ScanCandidate {
  addressHex: string;
  value: number;
}

export interface ScanProgress {
  scanning: boolean;
  progress: number;
  totalFound: number;
  candidates: ScanCandidate[];
  error?: string;
}

interface InternalEntry {
  addr: number;
  val: number;
}

const MAX_FIRST_SCAN_ENTRIES = 250_000;
const CHUNK_SIZE = 2048;

export class MemoryScanner {
  private entries: InternalEntry[] = [];

  reset(): void {
    this.entries = [];
  }

  async firstScan(
    adapter: EmulatorAdapter,
    startAddr: number,
    endAddr: number,
    condition: 'unknown' | 'exact',
    targetValue: number | undefined,
    onProgress: (state: ScanProgress) => void
  ): Promise<void> {
    this.entries = [];
    const totalBytes = Math.max(4, endAddr - startAddr);
    let processed = 0;

    for (let addr = startAddr; addr < endAddr; addr += CHUNK_SIZE) {
      const len = Math.min(CHUNK_SIZE, endAddr - addr);
      const buf = await adapter.readBytes(addr, len);
      if (buf) {
        for (let off = 0; off + 4 <= buf.length; off += 4) {
          const val = buf.readFloatLE(off);
          if (!Number.isFinite(val)) {
            continue;
          }
          if (condition === 'exact' && typeof targetValue === 'number') {
            if (Math.abs(val - targetValue) > 0.05) {
              continue;
            }
          }
          if (this.entries.length < MAX_FIRST_SCAN_ENTRIES) {
            this.entries.push({ addr: addr + off, val });
          }
        }
      }
      processed += len;
      if (processed % (CHUNK_SIZE * 16) === 0 || addr + len >= endAddr) {
        onProgress({
          scanning: addr + len < endAddr,
          progress: Math.min(100, Math.round((processed / totalBytes) * 100)),
          totalFound: this.entries.length,
          candidates: this.toDisplayCandidates()
        });
      }
    }
  }

  async nextScan(
    adapter: EmulatorAdapter,
    condition: ScanCondition,
    targetValue: number | undefined,
    onProgress: (state: ScanProgress) => void
  ): Promise<void> {
    if (this.entries.length === 0) {
      onProgress({
        scanning: false,
        progress: 100,
        totalFound: 0,
        candidates: [],
        error: 'Execute uma 1ª busca antes de filtrar.'
      });
      return;
    }

    const nextEntries: InternalEntry[] = [];
    const total = this.entries.length;

    for (let i = 0; i < total; i++) {
      const entry = this.entries[i];
      const current = await adapter.readFloat32(entry.addr);
      if (current !== null && Number.isFinite(current)) {
        const match = this.matchesCondition(entry.val, current, condition, targetValue);
        if (match) {
          nextEntries.push({ addr: entry.addr, val: current });
        }
      }
      if (i % 200 === 0 || i === total - 1) {
        onProgress({
          scanning: i < total - 1,
          progress: Math.min(100, Math.round(((i + 1) / total) * 100)),
          totalFound: nextEntries.length,
          candidates: nextEntries.slice(0, 80).map((e) => ({
            addressHex: `0x${e.addr.toString(16).toUpperCase().padStart(8, '0')}`,
            value: e.val
          }))
        });
      }
    }

    this.entries = nextEntries;
  }

  private matchesCondition(
    prev: number,
    curr: number,
    condition: ScanCondition,
    target?: number
  ): boolean {
    switch (condition) {
      case 'exact':
        return typeof target === 'number' && Math.abs(curr - target) <= 0.05;
      case 'changed':
        return Math.abs(curr - prev) > 0.0001;
      case 'unchanged':
        return Math.abs(curr - prev) <= 0.0001;
      case 'increased':
        return curr > prev + 0.0001;
      case 'decreased':
        return curr < prev - 0.0001;
      default:
        return true;
    }
  }

  private toDisplayCandidates(): ScanCandidate[] {
    return this.entries.slice(0, 80).map((e) => ({
      addressHex: `0x${e.addr.toString(16).toUpperCase().padStart(8, '0')}`,
      value: e.val
    }));
  }
}

