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

const CHUNK_SIZE = 4096;
const MAX_DISPLAY_CANDIDATES = 80;

function isPlausibleFloat(v: number): boolean {
  if (!Number.isFinite(v)) {
    return false;
  }
  const abs = Math.abs(v);
  if (abs > 1e7) {
    return false;
  }
  // Evita subnormais/ruído minúsculo que não representam coordenadas
  if (abs > 0 && abs < 1e-5) {
    return false;
  }
  return true;
}

export class MemoryScanner {
  private snapshot: Buffer | null = null;
  private activeMask: Uint8Array | null = null;
  private snapshotStart = 0;
  private snapshotEnd = 0;

  private candidateAddrs: Uint32Array | null = null;
  private candidateVals: Float32Array | null = null;
  private cancelled = false;

  cancel(): void {
    this.cancelled = true;
  }

  reset(): void {
    this.cancelled = true;
    this.snapshot = null;
    this.activeMask = null;
    this.snapshotStart = 0;
    this.snapshotEnd = 0;
    this.candidateAddrs = null;
    this.candidateVals = null;
  }

  async firstScan(
    adapter: EmulatorAdapter,
    startAddr: number,
    endAddr: number,
    condition: 'unknown' | 'exact',
    targetValue: number | undefined,
    onProgress: (state: ScanProgress) => void
  ): Promise<void> {
    this.reset();
    this.cancelled = false;
    const alignedStart = startAddr >>> 0;
    const alignedEnd = Math.max(alignedStart + 4, endAddr >>> 0);
    const totalBytes = alignedEnd - alignedStart;

    if (condition === 'unknown') {
      const ramCopy = Buffer.alloc(totalBytes);
      let processed = 0;

      for (let addr = alignedStart; addr < alignedEnd; addr += CHUNK_SIZE) {
        if (this.cancelled) {
          onProgress({
            scanning: false,
            progress: Math.min(100, Math.round((processed / totalBytes) * 100)),
            totalFound: 0,
            candidates: [],
            error: 'Busca pausada pelo usuário.'
          });
          return;
        }
        const len = Math.min(CHUNK_SIZE, alignedEnd - addr);
        const buf = await adapter.readBytes(addr, len);
        if (buf && buf.length === len) {
          buf.copy(ramCopy, addr - alignedStart);
        }
        processed += len;
        if (processed % (CHUNK_SIZE * 32) === 0 || addr + len >= alignedEnd) {
          onProgress({
            scanning: addr + len < alignedEnd,
            progress: Math.min(100, Math.round((processed / totalBytes) * 100)),
            totalFound: Math.floor(processed / 4),
            candidates: []
          });
        }
      }

      this.snapshot = ramCopy;
      this.activeMask = new Uint8Array(Math.floor(totalBytes / 4)).fill(1);
      this.snapshotStart = alignedStart;
      this.snapshotEnd = alignedEnd;
      onProgress({
        scanning: false,
        progress: 100,
        totalFound: Math.floor(totalBytes / 4),
        candidates: []
      });
      return;
    }

    // 1ª busca por valor exato varre toda a faixa sem limite artificial
    const matchedAddrs: number[] = [];
    const matchedVals: number[] = [];
    let processed = 0;

    for (let addr = alignedStart; addr < alignedEnd; addr += CHUNK_SIZE) {
      if (this.cancelled) {
        onProgress({
          scanning: false,
          progress: Math.min(100, Math.round((processed / totalBytes) * 100)),
          totalFound: matchedAddrs.length,
          candidates: this.formatDisplay(matchedAddrs, matchedVals),
          error: 'Busca pausada pelo usuário.'
        });
        return;
      }
      const len = Math.min(CHUNK_SIZE, alignedEnd - addr);
      const buf = await adapter.readBytes(addr, len);
      if (buf) {
        for (let off = 0; off + 4 <= buf.length; off += 4) {
          const val = buf.readFloatLE(off);
          if (!isPlausibleFloat(val)) {
            continue;
          }
          if (typeof targetValue === 'number' && Math.abs(val - targetValue) <= 0.05) {
            matchedAddrs.push((addr + off) >>> 0);
            matchedVals.push(val);
          }
        }
      }
      processed += len;
      if (processed % (CHUNK_SIZE * 32) === 0 || addr + len >= alignedEnd) {
        onProgress({
          scanning: addr + len < alignedEnd,
          progress: Math.min(100, Math.round((processed / totalBytes) * 100)),
          totalFound: matchedAddrs.length,
          candidates: this.formatDisplay(matchedAddrs, matchedVals)
        });
      }
    }

    this.candidateAddrs = Uint32Array.from(matchedAddrs);
    this.candidateVals = Float32Array.from(matchedVals);
  }

  async nextScan(
    adapter: EmulatorAdapter,
    condition: ScanCondition,
    targetValue: number | undefined,
    onProgress: (state: ScanProgress) => void
  ): Promise<void> {
    this.cancelled = false;
    if (this.snapshot) {
      await this.refineFromSnapshot(adapter, condition, targetValue, onProgress);
      return;
    }

    if (!this.candidateAddrs || !this.candidateVals || this.candidateAddrs.length === 0) {
      onProgress({
        scanning: false,
        progress: 100,
        totalFound: 0,
        candidates: [],
        error: 'Execute uma 1ª busca antes de filtrar.'
      });
      return;
    }

    const prevAddrs = this.candidateAddrs;
    const prevVals = this.candidateVals;
    const total = prevAddrs.length;

    const nextAddrs: number[] = [];
    const nextVals: number[] = [];
    const BATCH = 512;

    for (let start = 0; start < total; start += BATCH) {
      if (this.cancelled) {
        onProgress({
          scanning: false,
          progress: Math.min(100, Math.round((start / total) * 100)),
          totalFound: total,
          candidates: this.formatDisplay(Array.from(prevAddrs), Array.from(prevVals)),
          error: 'Busca pausada pelo usuário.'
        });
        return;
      }
      const end = Math.min(total, start + BATCH);
      const sliceAddrs = Array.from(prevAddrs.subarray(start, end));

      const values = adapter.readAddressesFloat32
        ? await adapter.readAddressesFloat32(sliceAddrs)
        : await Promise.all(sliceAddrs.map((a) => adapter.readFloat32(a)));

      for (let i = 0; i < values.length; i++) {
        const curr = values[i];
        const prev = prevVals[start + i];
        if (curr !== null && isPlausibleFloat(curr) && this.matchesCondition(prev, curr, condition, targetValue)) {
          nextAddrs.push(sliceAddrs[i]);
          nextVals.push(curr);
        }
      }

      onProgress({
        scanning: end < total,
        progress: Math.min(100, Math.round((end / total) * 100)),
        totalFound: nextAddrs.length,
        candidates: this.formatDisplay(nextAddrs, nextVals)
      });
    }

    this.candidateAddrs = Uint32Array.from(nextAddrs);
    this.candidateVals = Float32Array.from(nextVals);
  }

  private async refineFromSnapshot(
    adapter: EmulatorAdapter,
    condition: ScanCondition,
    targetValue: number | undefined,
    onProgress: (state: ScanProgress) => void
  ): Promise<void> {
    const snap = this.snapshot!;
    const mask = this.activeMask!;
    const alignedStart = this.snapshotStart;
    const alignedEnd = this.snapshotEnd;
    const totalBytes = alignedEnd - alignedStart;

    const nextSnapshot = Buffer.alloc(totalBytes);
    const nextAddrs: number[] = [];
    const nextVals: number[] = [];
    let processed = 0;

    for (let addr = alignedStart; addr < alignedEnd; addr += CHUNK_SIZE) {
      if (this.cancelled) {
        onProgress({
          scanning: false,
          progress: Math.min(100, Math.round((processed / totalBytes) * 100)),
          totalFound: nextAddrs.length,
          candidates: this.formatDisplay(nextAddrs, nextVals),
          error: 'Busca pausada pelo usuário.'
        });
        return;
      }
      const len = Math.min(CHUNK_SIZE, alignedEnd - addr);
      const buf = await adapter.readBytes(addr, len);
      if (buf && buf.length === len) {
        buf.copy(nextSnapshot, addr - alignedStart);
        for (let off = 0; off + 4 <= len; off += 4) {
          const snapOff = addr - alignedStart + off;
          const idx = snapOff >>> 2;
          if (mask[idx] === 0) {
            continue;
          }
          const prev = snap.readFloatLE(snapOff);
          const curr = buf.readFloatLE(off);
          if (!isPlausibleFloat(prev) || !isPlausibleFloat(curr)) {
            mask[idx] = 0;
            continue;
          }
          if (this.matchesCondition(prev, curr, condition, targetValue)) {
            nextAddrs.push((addr + off) >>> 0);
            nextVals.push(curr);
          } else {
            mask[idx] = 0;
          }
        }
      }
      processed += len;
      if (processed % (CHUNK_SIZE * 32) === 0 || addr + len >= alignedEnd) {
        onProgress({
          scanning: addr + len < alignedEnd,
          progress: Math.min(100, Math.round((processed / totalBytes) * 100)),
          totalFound: nextAddrs.length,
          candidates: this.formatDisplay(nextAddrs, nextVals)
        });
      }
    }

    if (nextAddrs.length > 600_000) {
      this.snapshot = nextSnapshot;
      this.candidateAddrs = null;
      this.candidateVals = null;
      return;
    }

    this.snapshot = null;
    this.activeMask = null;
    this.candidateAddrs = Uint32Array.from(nextAddrs);
    this.candidateVals = Float32Array.from(nextVals);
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

  private formatDisplay(addrs: number[], vals: number[]): ScanCandidate[] {
    const limit = Math.min(MAX_DISPLAY_CANDIDATES, addrs.length);
    const list: ScanCandidate[] = [];
    for (let i = 0; i < limit; i++) {
      list.push({
        addressHex: `0x${addrs[i].toString(16).toUpperCase().padStart(8, '0')}`,
        value: vals[i]
      });
    }
    return list;
  }
}
