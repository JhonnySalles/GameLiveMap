import {
  GTAVC_PC_BLOCK_COUNT,
  GTAVC_PC_SAVE_SIZE,
  GTAVC_PC_SCRIPT_SPACE,
  GTAVC_PS2_SCRIPT_SPACE,
  SaveCompatibilityStatus,
  SaveValidationReport
} from './save-converter.types';
import {
  finalizePcSaveBuffer,
  formatHex32,
  inferSlotFromStandardOrPs2Name,
  readUtf16LeTitle,
  verifyByteSumChecksum,
  walkLengthPrefixedBlocks,
  walkPcOuterBlocks,
  wrapPcBlock,
  wrapRawPcBlock0
} from './rw-save.utils';

const SCR_TAG = Buffer.from('SCR\0', 'ascii');
const GTAVC_SIMPLEVARS_PC_BYTES = 228;
const GTAVC_STATS_PS2_SIZE = 591;
const GTAVC_STATS_PC_SIZE = 595;
const GTAVC_PC_PREFIX_RE = /^GTAVCsf([1-8])(?:_pc)?\.b$/i;

export interface GtavcClassification {
  status: SaveCompatibilityStatus;
  canConvert: boolean;
  versionIdHex: string;
  internalTitle?: string;
  message: string;
}

export interface GtavcConversionResult {
  output: Buffer;
  alreadyPcFormat: boolean;
  validation: SaveValidationReport;
}

interface ParsedGtavcPs2Layout {
  simpleVars: Buffer;
  scrSection: Buffer;
  scriptSpace: number;
  scrPayloadSize: number;
  blocks1to22: Buffer[];
  versionIdHex: string;
  internalTitle: string;
}

export function validateGtavcPcSave(data: Buffer): SaveValidationReport {
  const errors: string[] = [];
  const csum = verifyByteSumChecksum(data);

  if (data.length !== GTAVC_PC_SAVE_SIZE) {
    errors.push(
      `Tamanho inválido: ${data.length} bytes (esperado ${GTAVC_PC_SAVE_SIZE} bytes).`
    );
  }
  if (!csum.valid) {
    errors.push(
      `Checksum inválido: armazenado ${formatHex32(csum.stored)}, calculado ${formatHex32(csum.computed)}.`
    );
  }

  const blocks = walkPcOuterBlocks(data, GTAVC_PC_BLOCK_COUNT);
  if (!blocks) {
    errors.push(`Estrutura de ${GTAVC_PC_BLOCK_COUNT} blocos PC inválida.`);
  }

  let scrOffset = -1;
  if (blocks && blocks[0]) {
    const b0Slice = data.subarray(blocks[0].start, blocks[0].start + blocks[0].size);
    const relScr = b0Slice.indexOf(SCR_TAG);
    if (relScr >= 0) {
      scrOffset = blocks[0].start + relScr;
    }
    if (scrOffset !== 236 && scrOffset !== 240) {
      errors.push(`Marcador "SCR" no offset ${scrOffset} (esperado 236 ou 240 para GTAVCMap).`);
    } else if (scrOffset + 12 <= data.length) {
      const scriptSpace = data.readUInt32LE(scrOffset + 8);
      if (scriptSpace !== GTAVC_PC_SCRIPT_SPACE) {
        errors.push(
          `Espaço de scripts inválido: ${scriptSpace} (esperado ${GTAVC_PC_SCRIPT_SPACE}).`
        );
      }
    }

    const bGarages = blocks[2];
    if (!bGarages || bGarages.size !== 7880 || data.readUInt32LE(bGarages.start) !== 7876) {
      errors.push('Bloco 2 (GARAGES) inválido (esperado size=7880, inner=7876).');
    }

    const bPickups = blocks[8];
    if (!bPickups || bPickups.size !== 17560 || data.readUInt32LE(bPickups.start) !== 17556) {
      errors.push('Bloco 8 (PICKUPS) inválido (esperado size=17560, inner=17556).');
    }

    const bStats = blocks[19];
    if (!bStats || bStats.size !== 600 || data.readUInt32LE(bStats.start) !== GTAVC_STATS_PC_SIZE) {
      errors.push(
        `Bloco 19 (STATS) inválido (esperado size=600, inner=${GTAVC_STATS_PC_SIZE}).`
      );
    }
  }

  const versionIdHex = data.length >= 56 ? formatHex32(data.readUInt32LE(52)) : '0x00000000';

  return {
    valid: errors.length === 0,
    gameKey: 'gtavc',
    fileSize: data.length,
    blockCount: blocks ? blocks.length : 0,
    firstBlockOffset: 0,
    versionIdHex,
    summaryText: `${GTAVC_PC_BLOCK_COUNT} blocos • SCR@${scrOffset} • scriptSpace=${GTAVC_PC_SCRIPT_SPACE} • Checksum ${csum.valid ? 'OK' : 'INVÁLIDO'}`,
    storedChecksum: csum.stored,
    computedChecksum: csum.computed,
    checksumValid: csum.valid,
    errors
  };
}

function parseGtavcPs2Layout(data: Buffer): ParsedGtavcPs2Layout | null {
  if (data.length < 70_000 || data.length > 350_000) {
    return null;
  }
  const csum = verifyByteSumChecksum(data);
  if (!csum.valid) {
    return null;
  }

  const body = data.subarray(0, data.length - 4);
  const chunks = walkLengthPrefixedBlocks(body, 0, 16);
  if (chunks.length < 7) {
    return null;
  }

  const c0 = chunks[0];
  const scrIdx = c0.indexOf(SCR_TAG);
  if (scrIdx < 200 || scrIdx > 320 || scrIdx + 12 > c0.length) {
    return null;
  }

  const scrStart = scrIdx - 4;
  const scrPayloadSize = c0.readUInt32LE(scrIdx + 4);
  const scriptSpace = c0.readUInt32LE(scrIdx + 8);
  if (
    (scriptSpace !== GTAVC_PS2_SCRIPT_SPACE && scriptSpace !== GTAVC_PC_SCRIPT_SPACE) ||
    scrPayloadSize < scriptSpace + 4
  ) {
    return null;
  }

  const blocks1to22: Buffer[] = [];
  for (let k = 1; k <= 6; k++) {
    const subs = walkLengthPrefixedBlocks(chunks[k], 0, 16);
    blocks1to22.push(...subs);
  }

  if (blocks1to22.length !== 22) {
    return null;
  }

  // Confirma sub-blocos críticos: Bloco 2 (Garages 7876), Bloco 8 (Pickups 17556), Bloco 19 (Stats 591/595)
  if (
    blocks1to22[1].length !== 7876 ||
    blocks1to22[7].length !== 17556 ||
    (blocks1to22[18].length !== GTAVC_STATS_PS2_SIZE &&
      blocks1to22[18].length !== GTAVC_STATS_PC_SIZE)
  ) {
    return null;
  }

  const internalTitle = readUtf16LeTitle(c0, 0, 24);
  const versionIdHex = c0.length >= 52 ? formatHex32(c0.readUInt32LE(48)) : '0x00000000';

  return {
    simpleVars: c0.subarray(0, scrStart),
    scrSection: c0.subarray(scrStart),
    scriptSpace,
    scrPayloadSize,
    blocks1to22,
    versionIdHex,
    internalTitle
  };
}

export function isGtavcSaveBuffer(data: Buffer): boolean {
  if (data.length === GTAVC_PC_SAVE_SIZE && validateGtavcPcSave(data).valid) {
    return true;
  }
  return parseGtavcPs2Layout(data) !== null;
}

export function classifyGtavcSave(data: Buffer): GtavcClassification {
  if (data.length === GTAVC_PC_SAVE_SIZE) {
    const check = validateGtavcPcSave(data);
    if (check.valid) {
      return {
        status: 'already-pc',
        canConvert: true,
        versionIdHex: check.versionIdHex,
        internalTitle: readUtf16LeTitle(data, 4, 24) || undefined,
        message: 'Já está no formato PC Classic válido (compatível com GTAVCMap).'
      };
    }
    return {
      status: 'unsupported-layout',
      canConvert: false,
      versionIdHex: check.versionIdHex,
      message: `Save GTA Vice City (201.828 B) falhou na validação PC: ${check.errors.join(' ')}`
    };
  }

  const ps2 = parseGtavcPs2Layout(data);
  if (ps2) {
    return {
      status: 'ready-ps2',
      canConvert: true,
      versionIdHex: ps2.versionIdHex,
      internalTitle: ps2.internalTitle || undefined,
      message:
        'Save PS2 de GTA Vice City compatível — pronto para conversão PC (GTAVCsfX.b / GTAVCMap).'
    };
  }

  return {
    status: 'invalid',
    canConvert: false,
    versionIdHex: data.length >= 4 ? formatHex32(data.readUInt32LE(0)) : '0x00000000',
    message: `Layout binário não reconhecido como save de GTA Vice City (${data.length} bytes).`
  };
}

export function convertGtavcPs2ToPc(input: Buffer): GtavcConversionResult {
  if (input.length === GTAVC_PC_SAVE_SIZE) {
    const validation = validateGtavcPcSave(input);
    if (!validation.valid) {
      throw new Error(`Save GTA Vice City PC inválido: ${validation.errors.join(' ')}`);
    }
    return {
      output: Buffer.from(input),
      alreadyPcFormat: true,
      validation
    };
  }

  const ps2 = parseGtavcPs2Layout(input);
  if (!ps2) {
    throw new Error(
      `Estrutura PS2 de GTA Vice City incompatível ou corrompida (${input.length} bytes).`
    );
  }

  // Bloco 0 PC: SimpleVars (228 B) + [u32 scrSizeTotal] + 'SCR\0' + ... -> SCR@236
  const svPc = Buffer.alloc(GTAVC_SIMPLEVARS_PC_BYTES, 0);
  ps2.simpleVars.subarray(0, Math.min(GTAVC_SIMPLEVARS_PC_BYTES, ps2.simpleVars.length)).copy(svPc, 0);

  // Ajusta scriptSpace (34344 -> 34336) removendo os 8 bytes extras finais do espaço de globais PS2
  const scrIdxInSection = 4; // [u32 scrSizeTotal]['SCR\0'][u32 scrPayloadSize][u32 scriptSpace]
  const trimDelta = ps2.scriptSpace - GTAVC_PC_SCRIPT_SPACE;
  const newScrPayloadSize = ps2.scrPayloadSize - trimDelta;
  const globalsStart = scrIdxInSection + 12;
  const globalsData = ps2.scrSection.subarray(globalsStart, globalsStart + GTAVC_PC_SCRIPT_SPACE);
  const postGlobals = ps2.scrSection.subarray(
    globalsStart + ps2.scriptSpace,
    scrIdxInSection + 8 + ps2.scrPayloadSize
  );

  const adjustedScr = Buffer.alloc(16 + GTAVC_PC_SCRIPT_SPACE + postGlobals.length, 0);
  adjustedScr.writeUInt32LE(newScrPayloadSize + 8, 0);
  SCR_TAG.copy(adjustedScr, 4);
  adjustedScr.writeUInt32LE(newScrPayloadSize, 8);
  adjustedScr.writeUInt32LE(GTAVC_PC_SCRIPT_SPACE, 12);
  globalsData.copy(adjustedScr, 16);
  postGlobals.copy(adjustedScr, 16 + GTAVC_PC_SCRIPT_SPACE);

  const block0Payload = Buffer.concat([svPc, adjustedScr]);
  const parts: Buffer[] = [wrapRawPcBlock0(block0Payload)];

  for (let i = 0; i < ps2.blocks1to22.length; i++) {
    let inner = ps2.blocks1to22[i];
    if (i + 1 === 19 && inner.length === GTAVC_STATS_PS2_SIZE) {
      inner = Buffer.concat([inner, Buffer.alloc(GTAVC_STATS_PC_SIZE - GTAVC_STATS_PS2_SIZE, 0)]);
    }
    parts.push(wrapPcBlock(inner));
  }

  const combined = Buffer.concat(parts);
  const output = finalizePcSaveBuffer(GTAVC_PC_SAVE_SIZE, combined);
  const validation = validateGtavcPcSave(output);
  if (!validation.valid) {
    throw new Error(
      `Falha na validação pós-conversão GTA Vice City PC: ${validation.errors.join(' ')}`
    );
  }

  return {
    output,
    alreadyPcFormat: false,
    validation
  };
}

export function inferGtavcSlotFromFileName(fileName: string): number | null {
  return inferSlotFromStandardOrPs2Name(fileName, GTAVC_PC_PREFIX_RE);
}

