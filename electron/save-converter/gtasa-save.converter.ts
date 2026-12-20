import {
  GTASA_BLOCK_MARKER,
  GTASA_MIN_BLOCKS,
  GTASA_PC_V10_B0_PAYLOAD,
  GTASA_PC_V10_B16_PAYLOAD,
  GTASA_PC_V10_B20_PAYLOAD,
  GTASA_PC_V10_B24_PAYLOAD,
  GTASA_PC_V10_B6_PAYLOAD,
  GTASA_PC_V10_VAR_SPACE,
  GTASA_PS2_NTSC_U_B0_PAYLOAD,
  GTASA_PS2_NTSC_U_B16_PAYLOAD,
  GTASA_PS2_NTSC_U_VAR_SPACE,
  GTASA_SAVE_SIZE,
  SaveCompatibilityStatus,
  SaveValidationReport
} from './save-converter.types';

const BLOCK_MARKER_BUF = Buffer.from(GTASA_BLOCK_MARKER, 'ascii');
const BLOCK_MARKER_LEN = BLOCK_MARKER_BUF.length;

export function findBlockOffsets(data: Buffer, limit = GTASA_MIN_BLOCKS): number[] {
  const offsets: number[] = [];
  let cursor = 0;
  while (offsets.length < limit && cursor <= data.length - BLOCK_MARKER_LEN) {
    const idx = data.indexOf(BLOCK_MARKER_BUF, cursor);
    if (idx === -1) {
      break;
    }
    offsets.push(idx);
    cursor = idx + BLOCK_MARKER_LEN;
  }
  return offsets;
}

export function computeSaveChecksum(body: Buffer): number {
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    sum = (sum + body[i]) >>> 0;
  }
  return sum >>> 0;
}

export function formatVersionIdHex(data: Buffer): string {
  if (data.length < 9) {
    return '0x00000000';
  }
  const val = data.readUInt32LE(5) >>> 0;
  return `0x${val.toString(16).toUpperCase().padStart(8, '0')}`;
}

function getPayloadLen(blocks: number[], index: number): number {
  if (index + 1 >= blocks.length) {
    return -1;
  }
  return blocks[index + 1] - (blocks[index] + BLOCK_MARKER_LEN);
}

export function validatePcV10Save(data: Buffer): SaveValidationReport {
  const errors: string[] = [];
  const blocks = findBlockOffsets(data, GTASA_MIN_BLOCKS);
  const firstBlockOffset = blocks.length > 0 ? blocks[0] : -1;

  if (data.length !== GTASA_SAVE_SIZE) {
    errors.push(`Tamanho inválido: ${data.length} bytes (esperado ${GTASA_SAVE_SIZE} bytes).`);
  }
  if (blocks.length < GTASA_MIN_BLOCKS) {
    errors.push(
      `Marcadores "BLOCK" insuficientes: ${blocks.length} encontrados (mínimo ${GTASA_MIN_BLOCKS}).`
    );
  }
  if (firstBlockOffset !== 0) {
    errors.push(`Primeiro marcador "BLOCK" no offset ${firstBlockOffset} (esperado 0).`);
  }

  const b0PayloadLen = getPayloadLen(blocks, 0);
  const b6PayloadLen = getPayloadLen(blocks, 6);
  const b16PayloadLen = getPayloadLen(blocks, 16);
  const b20PayloadLen = getPayloadLen(blocks, 20);
  const b24PayloadLen = getPayloadLen(blocks, 24);
  const varSpace =
    blocks.length > 1 && blocks[1] + 9 <= data.length ? data.readUInt32LE(blocks[1] + 5) : -1;

  if (b0PayloadLen !== GTASA_PC_V10_B0_PAYLOAD) {
    errors.push(
      `Payload do Bloco 0 inválido: ${b0PayloadLen} (esperado ${GTASA_PC_V10_B0_PAYLOAD}).`
    );
  }
  if (b6PayloadLen !== GTASA_PC_V10_B6_PAYLOAD) {
    errors.push(
      `Payload do Bloco 6 (PICKUPS) inválido: ${b6PayloadLen} (esperado ${GTASA_PC_V10_B6_PAYLOAD}).`
    );
  }
  if (b16PayloadLen !== GTASA_PC_V10_B16_PAYLOAD) {
    errors.push(
      `Payload do Bloco 16 (STATS) inválido: ${b16PayloadLen} (esperado ${GTASA_PC_V10_B16_PAYLOAD}).`
    );
  }
  if (b20PayloadLen !== GTASA_PC_V10_B20_PAYLOAD) {
    errors.push(
      `Payload do Bloco 20 (TAGS) inválido: ${b20PayloadLen} (esperado ${GTASA_PC_V10_B20_PAYLOAD}).`
    );
  }
  if (b24PayloadLen !== GTASA_PC_V10_B24_PAYLOAD) {
    errors.push(
      `Payload do Bloco 24 (STUNTJUMPS) inválido: ${b24PayloadLen} (esperado ${GTASA_PC_V10_B24_PAYLOAD}).`
    );
  }
  if (varSpace !== GTASA_PC_V10_VAR_SPACE) {
    errors.push(
      `var_space no Bloco 1 inválido: ${varSpace} (esperado ${GTASA_PC_V10_VAR_SPACE}).`
    );
  }

  let storedChecksum = 0;
  let computedChecksum = 0;
  let checksumValid = false;
  if (data.length >= 4) {
    storedChecksum = data.readUInt32LE(data.length - 4) >>> 0;
    computedChecksum = computeSaveChecksum(data.subarray(0, data.length - 4));
    checksumValid = storedChecksum === computedChecksum;
    if (!checksumValid) {
      errors.push(
        `Checksum inválido: armazenado 0x${storedChecksum.toString(16).toUpperCase().padStart(8, '0')}, calculado 0x${computedChecksum.toString(16).toUpperCase().padStart(8, '0')}.`
      );
    }
  } else {
    errors.push('Arquivo pequeno demais para conter checksum.');
  }

  return {
    valid: errors.length === 0,
    fileSize: data.length,
    blockCount: blocks.length,
    firstBlockOffset,
    versionIdHex: formatVersionIdHex(data),
    b0PayloadLen,
    b6PayloadLen,
    b16PayloadLen,
    b20PayloadLen,
    b24PayloadLen,
    varSpace,
    storedChecksum,
    computedChecksum,
    checksumValid,
    errors
  };
}

export interface SaveClassification {
  status: SaveCompatibilityStatus;
  canConvert: boolean;
  versionIdHex: string;
  message: string;
}

export function classifyGtasaSave(data: Buffer): SaveClassification {
  const versionIdHex = formatVersionIdHex(data);

  if (data.length !== GTASA_SAVE_SIZE) {
    return {
      status: 'invalid',
      canConvert: false,
      versionIdHex,
      message: `Tamanho incompatível: ${data.length} bytes (esperado ${GTASA_SAVE_SIZE} bytes).`
    };
  }

  const blocks = findBlockOffsets(data, GTASA_MIN_BLOCKS);
  if (blocks.length < GTASA_MIN_BLOCKS || blocks[0] !== 0) {
    return {
      status: 'invalid',
      canConvert: false,
      versionIdHex,
      message: `Estrutura BLOCK inválida (${blocks.length} marcadores, offset inicial ${blocks[0] ?? -1}).`
    };
  }

  const b0PayloadLen = getPayloadLen(blocks, 0);
  const b16PayloadLen = getPayloadLen(blocks, 16);
  const varSpace = data.readUInt32LE(blocks[1] + 5);

  // Idempotência: já está em PC v1.0
  if (
    b0PayloadLen === GTASA_PC_V10_B0_PAYLOAD &&
    b16PayloadLen === GTASA_PC_V10_B16_PAYLOAD &&
    varSpace === GTASA_PC_V10_VAR_SPACE
  ) {
    const check = validatePcV10Save(data);
    if (check.valid) {
      return {
        status: 'already-pc-v10',
        canConvert: true,
        versionIdHex,
        message: 'Já está no formato PC v1.0 válido (checksum OK).'
      };
    }
    return {
      status: 'unsupported-layout',
      canConvert: false,
      versionIdHex,
      message: `Parece PC v1.0, mas falhou na validação: ${check.errors.join(' ')}`
    };
  }

  // Formato PS2 NTSC-U esperado
  if (
    b0PayloadLen === GTASA_PS2_NTSC_U_B0_PAYLOAD &&
    b16PayloadLen === GTASA_PS2_NTSC_U_B16_PAYLOAD &&
    varSpace === GTASA_PS2_NTSC_U_VAR_SPACE
  ) {
    return {
      status: 'ready-ps2-ntscu',
      canConvert: true,
      versionIdHex,
      message: 'PS2 NTSC-U compatível — pronto para conversão para PC v1.0.'
    };
  }

  return {
    status: 'unsupported-layout',
    canConvert: false,
    versionIdHex,
    message: `Layout binário não suportado para conversão automática (Bloco 0=${b0PayloadLen}, var_space=${varSpace}, Bloco 16=${b16PayloadLen}; esperado PS2 NTSC-U: 328 / 43768 / 1936).`
  };
}

export interface ConvertGtasaSaveResult {
  output: Buffer;
  alreadyPcFormat: boolean;
  validation: SaveValidationReport;
}

export function convertPs2SaveToPcV10(input: Buffer): ConvertGtasaSaveResult {
  if (input.length !== GTASA_SAVE_SIZE) {
    throw new Error(
      `Tamanho de save inválido: ${input.length} bytes (esperado ${GTASA_SAVE_SIZE} bytes).`
    );
  }

  const blocks = findBlockOffsets(input, GTASA_MIN_BLOCKS);
  if (blocks.length < GTASA_MIN_BLOCKS || blocks[0] !== 0) {
    throw new Error(
      `Estrutura de blocos inválida: encontrados ${blocks.length} marcadores "BLOCK" (primeiro em ${blocks[0] ?? -1}).`
    );
  }

  const b1Start = blocks[1];
  const b17Start = blocks[17];
  const b0PayloadLen = getPayloadLen(blocks, 0);
  const b16PayloadLen = getPayloadLen(blocks, 16);
  const varSpace = input.readUInt32LE(b1Start + 5);

  // Idempotência: retorna cópia inalterada se já for PC v1.0 válido
  if (
    b0PayloadLen === GTASA_PC_V10_B0_PAYLOAD &&
    b16PayloadLen === GTASA_PC_V10_B16_PAYLOAD &&
    varSpace === GTASA_PC_V10_VAR_SPACE
  ) {
    const validation = validatePcV10Save(input);
    if (!validation.valid) {
      throw new Error(`Save já está com cabeçalho PC v1.0, mas falhou na validação: ${validation.errors.join(' ')}`);
    }
    return {
      output: Buffer.from(input),
      alreadyPcFormat: true,
      validation
    };
  }

  if (
    b0PayloadLen !== GTASA_PS2_NTSC_U_B0_PAYLOAD ||
    b16PayloadLen !== GTASA_PS2_NTSC_U_B16_PAYLOAD ||
    varSpace !== GTASA_PS2_NTSC_U_VAR_SPACE
  ) {
    throw new Error(
      `Layout binário incompatível com a conversão PS2 NTSC-U → PC v1.0 (Bloco 0=${b0PayloadLen}, var_space=${varSpace}, Bloco 16=${b16PayloadLen}).`
    );
  }

  // 1. Bloco 0: remove os últimos 16 bytes (328 -> 312)
  const block0Part = input.subarray(0, b1Start - 16);

  // 2. Blocos 1..16: sobrescreve var_space em b1_start + 5 com 43808 (0xAB20)
  const blocks1To16Part = Buffer.from(input.subarray(b1Start, b17Start));
  blocks1To16Part.writeUInt32LE(GTASA_PC_V10_VAR_SPACE, 5);

  // 3. Bloco 16: insere 4 bytes 0x00 antes de b17_start (1936 -> 1940)
  const block16Pad = Buffer.alloc(4, 0);

  // 4. Restante do arquivo (exceto checksum original) + 12 bytes 0x00
  const tailPart = input.subarray(b17Start, input.length - 4);
  const trailingPad = Buffer.alloc(12, 0);

  const rebuiltBody = Buffer.concat([
    block0Part,
    blocks1To16Part,
    block16Pad,
    tailPart,
    trailingPad
  ]);

  const checksum = computeSaveChecksum(rebuiltBody);
  const checksumBuf = Buffer.allocUnsafe(4);
  checksumBuf.writeUInt32LE(checksum, 0);

  const output = Buffer.concat([rebuiltBody, checksumBuf]);
  const validation = validatePcV10Save(output);
  if (!validation.valid) {
    throw new Error(
      `Falha na validação pós-conversão PC v1.0: ${validation.errors.join(' ')}`
    );
  }

  return {
    output,
    alreadyPcFormat: false,
    validation
  };
}

export function inferSlotFromFileName(fileName: string): number | null {
  const gtasaMatch = /^GTASAsf([1-8])(?:_pc)?\.b$/i.exec(fileName);
  if (gtasaMatch) {
    return Number(gtasaMatch[1]);
  }
  const leadingDigitMatch = /^([1-8]).*\.b$/i.exec(fileName);
  if (leadingDigitMatch) {
    return Number(leadingDigitMatch[1]);
  }
  return null;
}

