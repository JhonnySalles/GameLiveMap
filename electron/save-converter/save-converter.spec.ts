import * as fs from 'node:fs';
import * as path from 'node:path';
import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  classifyGta3Save,
  convertGta3Ps2ToPc,
  inferGta3SlotFromFileName,
  validateGta3PcSave
} from './gta3-save.converter';
import {
  classifyGtavcSave,
  convertGtavcPs2ToPc,
  inferGtavcSlotFromFileName,
  validateGtavcPcSave
} from './gtavc-save.converter';
import {
  classifyGtasaSave,
  computeSaveChecksum,
  convertPs2SaveToPcV10,
  inferSlotFromFileName,
  validatePcV10Save
} from './gtasa-save.converter';
import { findMatchingPs2Layer, findMatchingStandaloneLayer } from './layers';
import { parsePs2MemoryCard, scanPs2MemoryCard } from './ps2-memory-card.parser';
import {
  GTA3_PC_SAVE_SIZE,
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
  GTAVC_PC_SAVE_SIZE,
  PS2_MC_MAGIC
} from './save-converter.types';

function buildSyntheticPs2NtscUSave(): Buffer {
  const buf = Buffer.alloc(GTASA_SAVE_SIZE, 0);
  const marker = Buffer.from('BLOCK', 'ascii');

  // Payloads somados + 28 * 5 (140) + 4 (checksum) == 202752 => soma payloads == 202608
  const payloads = new Array<number>(28).fill(100);
  payloads[0] = GTASA_PS2_NTSC_U_B0_PAYLOAD; // 328
  payloads[6] = GTASA_PC_V10_B6_PAYLOAD; // 19923
  payloads[16] = GTASA_PS2_NTSC_U_B16_PAYLOAD; // 1936
  payloads[20] = GTASA_PC_V10_B20_PAYLOAD; // 104
  payloads[24] = GTASA_PC_V10_B24_PAYLOAD; // 4764

  const usedWithoutLast = payloads.slice(0, 27).reduce((a, b) => a + b, 0);
  const targetTotalPayloads = GTASA_SAVE_SIZE - 28 * 5 - 4;
  payloads[27] = targetTotalPayloads - usedWithoutLast;
  assert.ok(payloads[27] > 20, 'payload 27 deve acomodar padding de 12 bytes');

  let offset = 0;
  for (let i = 0; i < 28; i++) {
    marker.copy(buf, offset);
    if (i === 0) {
      buf.writeUInt32LE(0x641ddc4c, offset + 5);
    } else if (i === 1) {
      buf.writeUInt32LE(GTASA_PS2_NTSC_U_VAR_SPACE, offset + 5);
    } else {
      buf[offset + 5] = (i * 13) & 0xff;
    }
    offset += 5 + payloads[i];
  }

  const checksum = computeSaveChecksum(buf.subarray(0, GTASA_SAVE_SIZE - 4));
  buf.writeUInt32LE(checksum, GTASA_SAVE_SIZE - 4);
  return buf;
}

function buildSyntheticPs2MemoryCard(saveFile: Buffer, withEcc: boolean): Buffer {
  const pageLen = 512;
  const pagesPerCluster = 2;
  const clusterSize = pageLen * pagesPerCluster; // 1024
  const clustersPerCard = 512; // compacto para teste rápido
  const allocOffset = 41;
  const totalBytes = clustersPerCard * clusterSize;
  const clean = Buffer.alloc(totalBytes, 0);

  // Superbloco
  Buffer.from(PS2_MC_MAGIC, 'ascii').copy(clean, 0);
  clean.writeUInt16LE(pageLen, 40);
  clean.writeUInt16LE(pagesPerCluster, 42);
  clean.writeUInt16LE(16, 44);
  clean.writeUInt16LE(0xff00, 46);
  clean.writeUInt32LE(clustersPerCard, 48);
  clean.writeUInt32LE(allocOffset, 52);
  clean.writeUInt32LE(clustersPerCard - 1, 56);
  clean.writeUInt32LE(0, 60); // rootdir_cluster = 0

  // ifc_list[0] -> cluster físico 8; FAT cluster -> clusters físicos 9 e 10 (512 entradas)
  clean.writeUInt32LE(8, 80);
  clean.writeUInt32LE(9, 8 * clusterSize);
  clean.writeUInt32LE(10, 8 * clusterSize + 4);

  const writeFatEntry = (logicalCluster: number, value: number) => {
    const fatClusterIdx = Math.floor(logicalCluster / 256);
    const entryOffset = (logicalCluster % 256) * 4;
    const physCluster = 9 + fatClusterIdx;
    clean.writeUInt32LE(value >>> 0, physCluster * clusterSize + entryOffset);
  };

  const writeDirEntry = (
    physCluster: number,
    entryIndex: number,
    mode: number,
    length: number,
    cluster: number,
    name: string
  ) => {
    const base = physCluster * clusterSize + entryIndex * 512;
    clean.writeUInt16LE(mode, base);
    clean.writeUInt32LE(length, base + 4);
    clean.writeUInt32LE(cluster, base + 16);
    Buffer.from(name, 'ascii').copy(clean, base + 64);
  };

  // Root dir em cluster lógico 0 (físico 41), 3 entradas (., .., BASLUS-20946)
  writeFatEntry(0, 0x80000001);
  writeFatEntry(1, 0xffffffff);
  writeDirEntry(allocOffset + 0, 0, 0x8427, 3, 0, '.');
  writeDirEntry(allocOffset + 0, 1, 0x8427, 0, 0, '..');
  writeDirEntry(allocOffset + 1, 0, 0x8427, 3, 2, 'BASLUS-20946');

  // Pasta BASLUS-20946 em cluster lógico 2..3 (físico 43..44)
  writeFatEntry(2, 0x80000003);
  writeFatEntry(3, 0xffffffff);
  writeDirEntry(allocOffset + 2, 0, 0x8427, 3, 2, '.');
  writeDirEntry(allocOffset + 2, 1, 0x8427, 0, 0, '..');
  writeDirEntry(allocOffset + 3, 0, 0x8497, saveFile.length, 4, '6  Military Service.b');

  // Arquivo do save em clusters lógicos sequenciais a partir de 4
  const neededClusters = Math.ceil(saveFile.length / clusterSize);
  for (let i = 0; i < neededClusters; i++) {
    const logical = 4 + i;
    const next = i === neededClusters - 1 ? 0xffffffff : (0x80000000 | (logical + 1)) >>> 0;
    writeFatEntry(logical, next);
    const srcStart = i * clusterSize;
    const srcEnd = Math.min(srcStart + clusterSize, saveFile.length);
    saveFile.copy(clean, (allocOffset + logical) * clusterSize, srcStart, srcEnd);
  }

  if (!withEcc) {
    return clean;
  }

  // Adiciona 16 bytes de ECC dummy após cada página de 512 bytes
  const pageCount = totalBytes / pageLen;
  const withEccBuf = Buffer.alloc(pageCount * (pageLen + 16), 0xaa);
  for (let p = 0; p < pageCount; p++) {
    clean.copy(withEccBuf, p * (pageLen + 16), p * pageLen, (p + 1) * pageLen);
  }
  return withEccBuf;
}

describe('GTA SA PS2 → PC Save Converter Unit', () => {
  it('converte save PS2 NTSC-U para PC v1.0 e satisfaz todos os critérios da Seção 3', () => {
    const ps2Save = buildSyntheticPs2NtscUSave();
    const initialClass = classifyGtasaSave(ps2Save);
    assert.equal(initialClass.status, 'ready-ps2-ntscu');
    assert.equal(initialClass.canConvert, true);

    const converted = convertPs2SaveToPcV10(ps2Save);
    assert.equal(converted.alreadyPcFormat, false);
    assert.equal(converted.output.length, GTASA_SAVE_SIZE);
    assert.equal(converted.validation.valid, true);
    assert.equal(converted.validation.b0PayloadLen, GTASA_PC_V10_B0_PAYLOAD);
    assert.equal(converted.validation.b6PayloadLen, GTASA_PC_V10_B6_PAYLOAD);
    assert.equal(converted.validation.b16PayloadLen, GTASA_PC_V10_B16_PAYLOAD);
    assert.equal(converted.validation.b20PayloadLen, GTASA_PC_V10_B20_PAYLOAD);
    assert.equal(converted.validation.b24PayloadLen, GTASA_PC_V10_B24_PAYLOAD);
    assert.equal(converted.validation.varSpace, GTASA_PC_V10_VAR_SPACE);
    assert.equal(converted.validation.checksumValid, true);
  });

  it('é idempotente ao converter novamente um save já em formato PC v1.0', () => {
    const ps2Save = buildSyntheticPs2NtscUSave();
    const first = convertPs2SaveToPcV10(ps2Save);
    const second = convertPs2SaveToPcV10(first.output);

    assert.equal(second.alreadyPcFormat, true);
    assert.equal(Buffer.compare(first.output, second.output), 0);
    assert.equal(validatePcV10Save(second.output).valid, true);
  });

  it('rejeita save com tamanho ou estrutura inválida', () => {
    const invalid = Buffer.alloc(1024, 0);
    const cls = classifyGtasaSave(invalid);
    assert.equal(cls.status, 'invalid');
    assert.equal(cls.canConvert, false);
    assert.throws(() => convertPs2SaveToPcV10(invalid));
  });

  it('extrai save de imagem .ps2 com ECC e sem ECC e renomeia para GTASAsf6.b', () => {
    const ps2Save = buildSyntheticPs2NtscUSave();
    for (const withEcc of [false, true]) {
      const card = buildSyntheticPs2MemoryCard(ps2Save, withEcc);
      const parsed = parsePs2MemoryCard(card);

      assert.equal(parsed.header.hasEcc, withEcc);
      assert.equal(parsed.saves.length, 1);
      assert.equal(parsed.saves[0].folderName, 'BASLUS-20946');
      assert.equal(parsed.saves[0].region, 'NTSC-U');
      assert.equal(parsed.saves[0].slot, 6);
      assert.equal(parsed.saves[0].originalName, '6  Military Service.b');
      assert.equal(parsed.saves[0].targetFileName, 'GTASAsf6.b');
      assert.equal(Buffer.compare(parsed.saves[0].data, ps2Save), 0);
    }
  });

  it('rejeita buffer sem assinatura PS2', () => {
    assert.throws(() => parsePs2MemoryCard(Buffer.alloc(2048, 1)));
  });

  it('infere slot corretamente a partir do nome do arquivo', () => {
    assert.equal(inferSlotFromFileName('6  Military Service.b'), 6);
    assert.equal(inferSlotFromFileName('GTASAsf3.b'), 3);
    assert.equal(inferSlotFromFileName('GTASAsf8_pc.b'), 8);
    assert.equal(inferSlotFromFileName('meu_save.b'), null);
    assert.equal(inferGta3SlotFromFileName("2 'THE EXCHANGE'"), 2);
    assert.equal(inferGta3SlotFromFileName('GTA3sf4.b'), 4);
    assert.equal(inferGtavcSlotFromFileName('1: Shakedown'), 1);
    assert.equal(inferGtavcSlotFromFileName('GTAVCsf7.b'), 7);
  });

  it('detecta e converte todos os GTAs dos Memory Cards reais em sav/', () => {
    const savDir = path.resolve(process.cwd(), 'sav');
    const mc1Path = path.join(savDir, 'MemCard.ps2');
    const mc2Path = path.join(savDir, 'MemCard2.ps2');
    const mc3Path = path.join(savDir, 'MemCard3.ps2');

    if (fs.existsSync(mc1Path)) {
      const scan1 = scanPs2MemoryCard(fs.readFileSync(mc1Path));
      const matches1 = scan1.folders.flatMap((folder) =>
        folder.files
          .map((file) => ({ file, hit: findMatchingPs2Layer(file) }))
          .filter((x): x is { file: typeof x.file; hit: NonNullable<typeof x.hit> } => Boolean(x.hit))
      );

      const gta3Matches = matches1.filter((m) => m.hit.match.gameKey === 'gta3');
      const gtavcMatches = matches1.filter((m) => m.hit.match.gameKey === 'gtavc');
      assert.equal(gta3Matches.length, 3);
      assert.equal(gtavcMatches.length, 2);

      for (const m of gta3Matches) {
        const cls = classifyGta3Save(m.file.data);
        assert.equal(cls.status, 'ready-ps2');
        assert.equal(cls.canConvert, true);
        const conv = convertGta3Ps2ToPc(m.file.data);
        assert.equal(conv.alreadyPcFormat, false);
        assert.equal(conv.output.length, GTA3_PC_SAVE_SIZE);
        assert.equal(validateGta3PcSave(conv.output).valid, true);
        assert.equal(convertGta3Ps2ToPc(conv.output).alreadyPcFormat, true);
        assert.equal(findMatchingStandaloneLayer('extracted', m.file.data)?.gameKey, 'gta3');
      }

      for (const m of gtavcMatches) {
        const cls = classifyGtavcSave(m.file.data);
        assert.equal(cls.status, 'ready-ps2');
        assert.equal(cls.canConvert, true);
        const conv = convertGtavcPs2ToPc(m.file.data);
        assert.equal(conv.alreadyPcFormat, false);
        assert.equal(conv.output.length, GTAVC_PC_SAVE_SIZE);
        assert.equal(validateGtavcPcSave(conv.output).valid, true);
        assert.equal(convertGtavcPs2ToPc(conv.output).alreadyPcFormat, true);
        assert.equal(findMatchingStandaloneLayer('extracted', m.file.data)?.gameKey, 'gtavc');
      }
    }

    if (fs.existsSync(mc2Path)) {
      const scan2 = scanPs2MemoryCard(fs.readFileSync(mc2Path));
      const matches2 = scan2.folders.flatMap((folder) =>
        folder.files.map((file) => findMatchingPs2Layer(file)).filter(Boolean)
      );
      assert.equal(matches2.length, 0);
    }

    if (fs.existsSync(mc3Path)) {
      const scan3 = scanPs2MemoryCard(fs.readFileSync(mc3Path));
      const matches3 = scan3.folders.flatMap((folder) =>
        folder.files
          .map((file) => ({ file, hit: findMatchingPs2Layer(file) }))
          .filter((x): x is { file: typeof x.file; hit: NonNullable<typeof x.hit> } => Boolean(x.hit))
      );
      assert.equal(matches3.length, 1);
      assert.equal(matches3[0].hit.match.gameKey, 'gtasa');
      const convSa = matches3[0].hit.layer.convertToPc(matches3[0].file.data);
      assert.equal(convSa.validation.valid, true);
    }
  });
});

