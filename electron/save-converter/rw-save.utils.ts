/**
 * Utilitários compartilhados para saves binários RenderWare (GTA III / Vice City / San Andreas).
 */

export function computeByteSumChecksum(body: Buffer): number {
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    sum = (sum + body[i]) >>> 0;
  }
  return sum >>> 0;
}

export function verifyByteSumChecksum(data: Buffer): {
  valid: boolean;
  stored: number;
  computed: number;
} {
  if (data.length < 4) {
    return { valid: false, stored: 0, computed: 0 };
  }
  const stored = data.readUInt32LE(data.length - 4) >>> 0;
  const computed = computeByteSumChecksum(data.subarray(0, data.length - 4));
  return {
    valid: stored === computed,
    stored,
    computed
  };
}

export function formatHex32(value: number): string {
  return `0x${(value >>> 0).toString(16).toUpperCase().padStart(8, '0')}`;
}

export function readUtf16LeTitle(buf: Buffer, offset = 0, maxChars = 24): string {
  const byteLen = Math.min(maxChars * 2, Math.max(0, buf.length - offset));
  if (byteLen < 2) {
    return '';
  }
  const chars: string[] = [];
  for (let i = 0; i + 1 < byteLen; i += 2) {
    const code = buf.readUInt16LE(offset + i);
    if (code === 0) {
      break;
    }
    if (code >= 0x20 && code !== 0x7f) {
      chars.push(String.fromCharCode(code));
    }
  }
  return chars.join('').trim();
}

export function walkLengthPrefixedBlocks(
  buf: Buffer,
  startOffset = 0,
  maxBlocks = 64
): Buffer[] {
  const blocks: Buffer[] = [];
  let cursor = startOffset;
  while (blocks.length < maxBlocks && cursor + 4 <= buf.length) {
    const size = buf.readUInt32LE(cursor);
    const alignedSize = Math.ceil(size / 4) * 4;
    if (size === 0 || cursor + 4 + alignedSize > buf.length) {
      break;
    }
    blocks.push(buf.subarray(cursor + 4, cursor + 4 + size));
    cursor += 4 + alignedSize;
  }
  return blocks;
}

export function walkPcOuterBlocks(
  buf: Buffer,
  expectedCount: number
): Array<{ start: number; size: number }> | null {
  if (buf.length < 8) {
    return null;
  }
  const limit = buf.length - 4;
  const blocks: Array<{ start: number; size: number }> = [];
  let cursor = 0;

  for (let i = 0; i < expectedCount; i++) {
    if (cursor + 4 > limit) {
      return null;
    }
    const size = buf.readUInt32LE(cursor);
    if (size < 4 || cursor + 4 + size > limit) {
      return null;
    }
    blocks.push({ start: cursor + 4, size });
    cursor += 4 + Math.ceil(size / 4) * 4;
  }
  return blocks;
}

export function wrapRawPcBlock0(payload: Buffer): Buffer {
  const alignedPayloadLen = Math.ceil(payload.length / 4) * 4;
  const out = Buffer.alloc(4 + alignedPayloadLen, 0);
  out.writeUInt32LE(alignedPayloadLen, 0);
  payload.copy(out, 4);
  return out;
}

export function wrapPcBlock(innerPayload: Buffer): Buffer {
  const innerWithLen = 4 + innerPayload.length;
  const alignedOuterSize = Math.ceil(innerWithLen / 4) * 4;
  const out = Buffer.alloc(4 + alignedOuterSize, 0);
  out.writeUInt32LE(alignedOuterSize, 0);
  out.writeUInt32LE(innerPayload.length, 4);
  innerPayload.copy(out, 8);
  return out;
}

export function finalizePcSaveBuffer(targetSize: number, content: Buffer): Buffer {
  if (content.length > targetSize - 4) {
    throw new Error(
      `Conteúdo excede o tamanho fixo do save PC (${content.length} > ${targetSize - 4} bytes).`
    );
  }
  const output = Buffer.alloc(targetSize, 0);
  content.copy(output, 0);
  const checksum = computeByteSumChecksum(output.subarray(0, targetSize - 4));
  output.writeUInt32LE(checksum, targetSize - 4);
  return output;
}

export function inferSlotFromStandardOrPs2Name(
  fileName: string,
  pcPrefixPattern: RegExp
): number | null {
  const pcMatch = pcPrefixPattern.exec(fileName);
  if (pcMatch) {
    return Number(pcMatch[1]);
  }
  const ps2Match = /^([1-8])(?:\s|[:'"_\-.]|$)/.exec(fileName.trim());
  if (ps2Match) {
    return Number(ps2Match[1]);
  }
  return null;
}

