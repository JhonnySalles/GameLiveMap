import {
  GTA3_PC_BLOCK_COUNT,
  GTA3_PC_SAVE_SIZE,
  GTA3_PC_SCRIPT_SPACE,
  GTA3_PC_SCR_OFFSET,
  SaveCompatibilityStatus,
  SaveValidationReport
} from './save-converter.types';
import {
  finalizePcSaveBuffer,
  formatHex32,
  inferSlotFromStandardOrPs2Name,
  verifyByteSumChecksum,
  walkLengthPrefixedBlocks,
  walkPcOuterBlocks,
  wrapPcBlock,
  wrapRawPcBlock0
} from './rw-save.utils';

const SCR_TAG = Buffer.from('SCR\0', 'ascii');
const GTA3_SIMPLEVARS_PC_BYTES = 188;
const GTA3_BLOCK16_PS2_SIZE = 276;
const GTA3_BLOCK16_PC_SIZE = 316;
const GTA3_PC_PREFIX_RE = /^GTA3sf([1-8])(?:_pc)?\.b$/i;

export interface Gta3Classification {
  status: SaveCompatibilityStatus;
  canConvert: boolean;
  versionIdHex: string;
  message: string;
}

export interface Gta3ConversionResult {
  output: Buffer;
  alreadyPcFormat: boolean;
  validation: SaveValidationReport;
}

interface ParsedGta3Ps2Layout {
  simpleVars: Buffer;
  scrFull: Buffer;
  blocks1to19: Buffer[];
  versionIdHex: string;
}

function assertPcInnerBlock(
  data: Buffer,
  blocks: Array<{ start: number; size: number }>,
  blockIdx: number,
  expectedInnerSize: number,
  label: string,
  errors: string[]
): void {
  const b = blocks[blockIdx];
  if (!b) {
    errors.push(`Bloco ${blockIdx} (${label}) ausente.`);
    return;
  }
  if (b.size !== expectedInnerSize + 4) {
    errors.push(
      `Bloco ${blockIdx} (${label}) com tamanho externo ${b.size} (esperado ${expectedInnerSize + 4}).`
    );
    return;
  }
  const innerSize = data.readUInt32LE(b.start);
  if (innerSize !== expectedInnerSize) {
    errors.push(
      `Bloco ${blockIdx} (${label}) com tamanho interno ${innerSize} (esperado ${expectedInnerSize}).`
    );
  }
}

export function validateGta3PcSave(data: Buffer): SaveValidationReport {
  const errors: string[] = [];
  const csum = verifyByteSumChecksum(data);

  if (data.length !== GTA3_PC_SAVE_SIZE) {
    errors.push(
      `Tamanho inválido: ${data.length} bytes (esperado ${GTA3_PC_SAVE_SIZE} bytes).`
    );
  }
  if (!csum.valid) {
    errors.push(
      `Checksum inválido: armazenado ${formatHex32(csum.stored)}, calculado ${formatHex32(csum.computed)}.`
    );
  }

  const blocks = walkPcOuterBlocks(data, GTA3_PC_BLOCK_COUNT);
  if (!blocks) {
    errors.push(`Estrutura de ${GTA3_PC_BLOCK_COUNT} blocos PC inválida.`);
  }

  const scrOffset = data.indexOf(SCR_TAG);
  if (scrOffset !== GTA3_PC_SCR_OFFSET) {
    errors.push(
      `Marcador "SCR" no offset ${scrOffset} (esperado ${GTA3_PC_SCR_OFFSET} para GTAIIIMap).`
    );
  } else {
    const scrSecond = data.indexOf(SCR_TAG, scrOffset + 4);
    if (scrSecond !== -1) {
      errors.push(`Marcador "SCR" duplicado no offset ${scrSecond}.`);
    }
    if (scrOffset + 12 <= data.length) {
      const scriptSpace = data.readUInt32LE(scrOffset + 8);
      if (scriptSpace !== GTA3_PC_SCRIPT_SPACE) {
        errors.push(
          `Espaço de scripts inválido: ${scriptSpace} (esperado ${GTA3_PC_SCRIPT_SPACE}).`
        );
      }
    }
  }

  if (blocks) {
    assertPcInnerBlock(data, blocks, 2, 5484, 'GARAGES', errors);
    assertPcInnerBlock(data, blocks, 6, 1032, 'PATHS', errors);
    assertPcInnerBlock(data, blocks, 7, 9492, 'PICKUPS', errors);
    assertPcInnerBlock(data, blocks, 16, GTA3_BLOCK16_PC_SIZE, 'STREAMING/PACKAGES', errors);
    assertPcInnerBlock(data, blocks, 17, 420, 'STATS', errors);
  }

  const versionIdHex = data.length >= 8 ? formatHex32(data.readUInt32LE(4)) : '0x00000000';

  return {
    valid: errors.length === 0,
    gameKey: 'gta3',
    fileSize: data.length,
    blockCount: blocks ? blocks.length : 0,
    firstBlockOffset: 0,
    versionIdHex,
    summaryText: `${GTA3_PC_BLOCK_COUNT} blocos • SCR@${scrOffset} • scriptSpace=${GTA3_PC_SCRIPT_SPACE} • Checksum ${csum.valid ? 'OK' : 'INVÁLIDO'}`,
    storedChecksum: csum.stored,
    computedChecksum: csum.computed,
    checksumValid: csum.valid,
    errors
  };
}

function parseGta3Ps2Layout(data: Buffer): ParsedGta3Ps2Layout | null {
  if (data.length < 70_000 || data.length > 350_000) {
    return null;
  }
  const csum = verifyByteSumChecksum(data);
  if (!csum.valid) {
    return null;
  }

  const body = data.subarray(0, data.length - 4);
  const chunks = walkLengthPrefixedBlocks(body, 0, 16);
  if (chunks.length < 3) {
    return null;
  }

  const c0 = chunks[0];
  const c1 = chunks[1];
  const c2 = chunks[2];

  const scrIdx = c0.indexOf(SCR_TAG);
  if (scrIdx < 120 || scrIdx > 220 || scrIdx + 12 > c0.length) {
    return null;
  }

  const scrStart = scrIdx - 4;
  const scrSizeTotal = c0.readUInt32LE(scrStart);
  const scrPayloadSize = c0.readUInt32LE(scrIdx + 4);
  const scriptSpace = c0.readUInt32LE(scrIdx + 8);
  if (scriptSpace !== GTA3_PC_SCRIPT_SPACE || scrPayloadSize < scriptSpace + 4) {
    return null;
  }

  const afterScr = scrStart + 4 + scrSizeTotal;
  if (afterScr > c0.length) {
    return null;
  }

  const b1to3 = walkLengthPrefixedBlocks(c0, afterScr, 8);
  const b4to6 = walkLengthPrefixedBlocks(c1, 0, 8);
  const b7to19 = walkLengthPrefixedBlocks(c2, 0, 20);
  const blocks1to19 = [...b1to3, ...b4to6, ...b7to19];

  if (b1to3.length !== 3 || b4to6.length !== 3 || b7to19.length !== 13 || blocks1to19.length !== 19) {
    return null;
  }

  // Confirma assinaturas estruturais de GTA III nos sub-blocos críticos
  if (
    blocks1to19[1].length !== 5484 ||
    blocks1to19[5].length !== 1032 ||
    blocks1to19[6].length !== 9492 ||
    (blocks1to19[15].length !== GTA3_BLOCK16_PS2_SIZE &&
      blocks1to19[15].length !== GTA3_BLOCK16_PC_SIZE) ||
    blocks1to19[16].length !== 420
  ) {
    return null;
  }

  return {
    simpleVars: c0.subarray(0, scrStart),
    scrFull: c0.subarray(scrStart, afterScr),
    blocks1to19,
    versionIdHex: formatHex32(c0.readUInt32LE(0))
  };
}

export function isGta3SaveBuffer(data: Buffer): boolean {
  if (data.length === GTA3_PC_SAVE_SIZE && validateGta3PcSave(data).valid) {
    return true;
  }
  return parseGta3Ps2Layout(data) !== null;
}

export function classifyGta3Save(data: Buffer): Gta3Classification {
  if (data.length === GTA3_PC_SAVE_SIZE) {
    const check = validateGta3PcSave(data);
    if (check.valid) {
      return {
        status: 'already-pc',
        canConvert: true,
        versionIdHex: check.versionIdHex,
        message: 'Já está no formato PC Classic válido (compatível com GTAIIIMap).'
      };
    }
    return {
      status: 'unsupported-layout',
      canConvert: false,
      versionIdHex: check.versionIdHex,
      message: `Save GTA III (201.820 B) falhou na validação PC: ${check.errors.join(' ')}`
    };
  }

  const ps2 = parseGta3Ps2Layout(data);
  if (ps2) {
    return {
      status: 'ready-ps2',
      canConvert: true,
      versionIdHex: ps2.versionIdHex,
      message: 'Save PS2 de GTA III compatível — pronto para conversão PC (GTA3sfX.b / GTAIIIMap).'
    };
  }

  return {
    status: 'invalid',
    canConvert: false,
    versionIdHex: data.length >= 4 ? formatHex32(data.readUInt32LE(0)) : '0x00000000',
    message: `Layout binário não reconhecido como save de GTA III (${data.length} bytes).`
  };
}

export function convertGta3Ps2ToPc(input: Buffer): Gta3ConversionResult {
  if (input.length === GTA3_PC_SAVE_SIZE) {
    const validation = validateGta3PcSave(input);
    if (!validation.valid) {
      throw new Error(
        `Save GTA III PC inválido: ${validation.errors.join(' ')}`
      );
    }
    return {
      output: Buffer.from(input),
      alreadyPcFormat: true,
      validation
    };
  }

  const ps2 = parseGta3Ps2Layout(input);
  if (!ps2) {
    throw new Error(
      `Estrutura PS2 de GTA III incompatível ou corrompida (${input.length} bytes).`
    );
  }

  // Bloco 0 PC: SimpleVars (188 B) + [u32 scrSizeTotal] + 'SCR\0' + ...
  // Garante 'SCR\0' exatamente no offset 196 (4 B header bloco 0 + 188 B + 4 B scrSizeTotal).
  const svPc = Buffer.alloc(GTA3_SIMPLEVARS_PC_BYTES, 0);
  ps2.simpleVars.subarray(0, Math.min(GTA3_SIMPLEVARS_PC_BYTES, ps2.simpleVars.length)).copy(svPc, 0);
  const block0Payload = Buffer.concat([svPc, ps2.scrFull]);

  const parts: Buffer[] = [wrapRawPcBlock0(block0Payload)];
  for (let i = 0; i < ps2.blocks1to19.length; i++) {
    let inner = ps2.blocks1to19[i];
    // Bloco 16 no PS2 possui 276 B; no PC possui 316 B (40 B finais adicionais zerados).
    if (i + 1 === 16 && inner.length === GTA3_BLOCK16_PS2_SIZE) {
      inner = Buffer.concat([inner, Buffer.alloc(GTA3_BLOCK16_PC_SIZE - GTA3_BLOCK16_PS2_SIZE, 0)]);
    }
    parts.push(wrapPcBlock(inner));
  }

  const combined = Buffer.concat(parts);
  const output = finalizePcSaveBuffer(GTA3_PC_SAVE_SIZE, combined);
  const validation = validateGta3PcSave(output);
  if (!validation.valid) {
    throw new Error(
      `Falha na validação pós-conversão GTA III PC: ${validation.errors.join(' ')}`
    );
  }

  return {
    output,
    alreadyPcFormat: false,
    validation
  };
}

export function inferGta3SlotFromFileName(fileName: string): number | null {
  return inferSlotFromStandardOrPs2Name(fileName, GTA3_PC_PREFIX_RE);
}

