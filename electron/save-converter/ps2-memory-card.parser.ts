import {
  GTASA_SAVE_FOLDERS,
  GtasaRegion,
  PS2_MC_MAGIC
} from './save-converter.types';

const PS2_ECC_BYTES = 16;
const PS2_DIR_ENTRY_SIZE = 512;
const PS2_DF_EXISTS = 0x8000;
const PS2_DF_DIR = 0x0020;
const PS2_FAT_ALLOCATED_FLAG = 0x80000000;
const PS2_FAT_EOF = 0xffffffff;

const SYSTEM_ICON_FILES = new Set(['icon.sys']);

export interface Ps2MemoryCardHeader {
  pageLen: number;
  pagesPerCluster: number;
  pagesPerBlock: number;
  clustersPerCard: number;
  allocOffset: number;
  allocEnd: number;
  rootDirCluster: number;
  hasEcc: boolean;
  fileSizeBytes: number;
}

export interface Ps2GenericFileEntry {
  folderName: string;
  fileName: string;
  mode: number;
  sizeBytes: number;
  cluster: number;
  data: Buffer;
}

export interface Ps2GenericFolder {
  name: string;
  mode: number;
  declaredEntries: number;
  cluster: number;
  files: Ps2GenericFileEntry[];
}

export interface Ps2GenericCardScan {
  header: Ps2MemoryCardHeader;
  folders: Ps2GenericFolder[];
}

interface Ps2DirectoryEntry {
  mode: number;
  length: number;
  cluster: number;
  name: string;
}

function readNullTerminatedAscii(buf: Buffer, start: number, end: number): string {
  const slice = buf.subarray(start, end);
  const zeroIdx = slice.indexOf(0);
  const trimmed = zeroIdx >= 0 ? slice.subarray(0, zeroIdx) : slice;
  return trimmed.toString('ascii').trim();
}

export function isPs2MemoryCardBuffer(rawBuffer: Buffer): boolean {
  if (rawBuffer.length < 208) {
    return false;
  }
  return rawBuffer.subarray(0, PS2_MC_MAGIC.length).toString('ascii') === PS2_MC_MAGIC;
}

export function isPs2SystemAssetFile(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return (
    SYSTEM_ICON_FILES.has(lower) ||
    lower.endsWith('.ico') ||
    lower.endsWith('.icn')
  );
}

function stripEcc(rawBuffer: Buffer, pageLen: number): Buffer {
  const physPageLen = pageLen + PS2_ECC_BYTES;
  const pageCount = Math.floor(rawBuffer.length / physPageLen);
  const clean = Buffer.allocUnsafe(pageCount * pageLen);
  for (let i = 0; i < pageCount; i++) {
    const srcStart = i * physPageLen;
    rawBuffer.copy(clean, i * pageLen, srcStart, srcStart + pageLen);
  }
  return clean;
}

/**
 * Parser genérico de Memory Card PS2 (MCFS).
 * Extrai todas as pastas e arquivos ativos sem acoplamento a um jogo específico.
 */
export function scanPs2MemoryCard(rawBuffer: Buffer): Ps2GenericCardScan {
  if (!isPs2MemoryCardBuffer(rawBuffer)) {
    throw new Error(
      'Arquivo inválido: assinatura do superbloco PS2 ("Sony PS2 Memory Card Format ") não encontrada.'
    );
  }

  const pageLen = rawBuffer.readUInt16LE(40);
  const pagesPerCluster = rawBuffer.readUInt16LE(42);
  const pagesPerBlock = rawBuffer.readUInt16LE(44);
  const clustersPerCard = rawBuffer.readUInt32LE(48);
  const allocOffset = rawBuffer.readUInt32LE(52);
  const allocEnd = rawBuffer.readUInt32LE(56);
  const rootDirCluster = rawBuffer.readUInt32LE(60);

  if (pageLen === 0 || pagesPerCluster === 0 || clustersPerCard === 0) {
    throw new Error('Superbloco PS2 corrompido: parâmetros de geometria inválidos.');
  }

  const totalPages = clustersPerCard * pagesPerCluster;
  const expectedNoEcc = totalPages * pageLen;
  const expectedWithEcc = totalPages * (pageLen + PS2_ECC_BYTES);

  let hasEcc = false;
  let cardData: Buffer;

  if (rawBuffer.length === expectedWithEcc) {
    hasEcc = true;
    cardData = stripEcc(rawBuffer, pageLen);
  } else if (rawBuffer.length === expectedNoEcc) {
    hasEcc = false;
    cardData = rawBuffer;
  } else if (
    rawBuffer.length > expectedNoEcc &&
    rawBuffer.length % (pageLen + PS2_ECC_BYTES) === 0
  ) {
    hasEcc = true;
    cardData = stripEcc(rawBuffer, pageLen);
  } else {
    throw new Error(
      `Tamanho de imagem .ps2 inesperado: ${rawBuffer.length} bytes (esperado ${expectedWithEcc} bytes com ECC ou ${expectedNoEcc} bytes sem ECC).`
    );
  }

  const header: Ps2MemoryCardHeader = {
    pageLen,
    pagesPerCluster,
    pagesPerBlock,
    clustersPerCard,
    allocOffset,
    allocEnd,
    rootDirCluster,
    hasEcc,
    fileSizeBytes: rawBuffer.length
  };

  const clusterSize = pageLen * pagesPerCluster;
  const entriesPerCluster = Math.floor(clusterSize / 4);
  const totalPhysicalClusters = Math.floor(cardData.length / clusterSize);

  const readPhysicalCluster = (clusterIndex: number): Buffer => {
    if (clusterIndex < 0 || clusterIndex >= totalPhysicalClusters) {
      throw new Error(
        `Acesso fora dos limites da imagem .ps2: cluster físico ${clusterIndex} (máximo ${totalPhysicalClusters - 1}).`
      );
    }
    const start = clusterIndex * clusterSize;
    return cardData.subarray(start, start + clusterSize);
  };

  const ifcList: number[] = [];
  for (let i = 0; i < 32; i++) {
    const clusterPtr = cardData.readUInt32LE(80 + i * 4);
    if (clusterPtr !== 0 && clusterPtr !== PS2_FAT_EOF && clusterPtr < totalPhysicalClusters) {
      ifcList.push(clusterPtr);
    }
  }

  if (ifcList.length === 0) {
    throw new Error('Tabela FAT indireta (ifc_list) vazia ou inválida na imagem .ps2.');
  }

  const fatValues: number[] = [];
  for (const ifcCluster of ifcList) {
    const ifcData = readPhysicalCluster(ifcCluster);
    for (let i = 0; i < entriesPerCluster; i++) {
      const fatCluster = ifcData.readUInt32LE(i * 4);
      if (fatCluster === 0 || fatCluster === PS2_FAT_EOF || fatCluster >= totalPhysicalClusters) {
        continue;
      }
      const fatData = readPhysicalCluster(fatCluster);
      for (let j = 0; j < entriesPerCluster; j++) {
        fatValues.push(fatData.readUInt32LE(j * 4));
      }
    }
  }

  const fat = Uint32Array.from(fatValues);

  const readClusterChain = (startLogicalCluster: number, lengthBytes?: number): Buffer => {
    const chunks: Buffer[] = [];
    const visited = new Set<number>();
    let current = startLogicalCluster;
    let totalRead = 0;
    const maxSteps = Math.max(clustersPerCard, 1);

    for (let step = 0; step < maxSteps; step++) {
      if (visited.has(current)) {
        break;
      }
      visited.add(current);

      const physCluster = allocOffset + current;
      if (physCluster >= totalPhysicalClusters) {
        break;
      }
      const chunk = readPhysicalCluster(physCluster);
      chunks.push(chunk);
      totalRead += chunk.length;

      if (lengthBytes !== undefined && totalRead >= lengthBytes) {
        break;
      }

      if (current < 0 || current >= fat.length) {
        break;
      }

      const nextVal = fat[current] >>> 0;
      if (nextVal === PS2_FAT_EOF || (nextVal & PS2_FAT_ALLOCATED_FLAG) === 0) {
        break;
      }
      current = (nextVal & 0x7fffffff) >>> 0;
    }

    const full = Buffer.concat(chunks);
    return lengthBytes !== undefined ? full.subarray(0, lengthBytes) : full;
  };

  const readDirectoryEntries = (
    dirLogicalCluster: number,
    expectedEntryCount?: number
  ): Ps2DirectoryEntry[] => {
    const initialData = readClusterChain(dirLogicalCluster);
    if (initialData.length < PS2_DIR_ENTRY_SIZE) {
      return [];
    }

    const firstName = readNullTerminatedAscii(initialData, 64, 96);
    const dotLength = firstName === '.' ? initialData.readUInt32LE(4) : 0;
    // Em subdiretórios reais PS2, a entrada "." tem length = 0 e a contagem real vem da pasta pai.
    const declaredCount =
      expectedEntryCount && expectedEntryCount > 0 ? expectedEntryCount : dotLength;

    const maxBytes =
      declaredCount > 0 && declaredCount * PS2_DIR_ENTRY_SIZE <= initialData.length
        ? declaredCount * PS2_DIR_ENTRY_SIZE
        : initialData.length;

    const entries: Ps2DirectoryEntry[] = [];
    for (let offset = 0; offset + PS2_DIR_ENTRY_SIZE <= maxBytes; offset += PS2_DIR_ENTRY_SIZE) {
      const mode = initialData.readUInt16LE(offset);
      const length = initialData.readUInt32LE(offset + 4);
      const cluster = initialData.readUInt32LE(offset + 16);
      const name = readNullTerminatedAscii(initialData, offset + 64, offset + 96);

      if (mode === 0xffff || (mode & PS2_DF_EXISTS) === 0 || !name || name === '.' || name === '..') {
        continue;
      }
      entries.push({ mode, length, cluster, name });
    }
    return entries;
  };

  const rootEntries = readDirectoryEntries(rootDirCluster);
  const folders: Ps2GenericFolder[] = [];

  for (const folderEntry of rootEntries) {
    if ((folderEntry.mode & PS2_DF_DIR) === 0) {
      continue;
    }

    const subEntries = readDirectoryEntries(folderEntry.cluster, folderEntry.length);
    const files: Ps2GenericFileEntry[] = [];

    for (const entry of subEntries) {
      if ((entry.mode & PS2_DF_DIR) !== 0) {
        continue;
      }
      const data = readClusterChain(entry.cluster, entry.length);
      files.push({
        folderName: folderEntry.name,
        fileName: entry.name,
        mode: entry.mode,
        sizeBytes: data.length,
        cluster: entry.cluster,
        data
      });
    }

    folders.push({
      name: folderEntry.name,
      mode: folderEntry.mode,
      declaredEntries: folderEntry.length,
      cluster: folderEntry.cluster,
      files
    });
  }

  return { header, folders };
}

export interface Ps2ExtractedSaveFile {
  id: string;
  slot: number;
  folderName: string;
  region: GtasaRegion;
  originalName: string;
  targetFileName: string;
  sizeBytes: number;
  data: Buffer;
}

export interface Ps2MemoryCardParseResult {
  header: Ps2MemoryCardHeader;
  saves: Ps2ExtractedSaveFile[];
}

function detectGtasaRegion(folderName: string): GtasaRegion | null {
  const upper = folderName.toUpperCase();
  for (const candidate of GTASA_SAVE_FOLDERS) {
    if (upper.startsWith(candidate.prefix)) {
      return candidate.region;
    }
  }
  return null;
}

/**
 * Wrapper de compatibilidade para extração de saves GTA San Andreas (.b)
 * sobre o parser genérico scanPs2MemoryCard.
 */
export function parsePs2MemoryCard(rawBuffer: Buffer): Ps2MemoryCardParseResult {
  const scan = scanPs2MemoryCard(rawBuffer);
  const saves: Ps2ExtractedSaveFile[] = [];

  for (const folder of scan.folders) {
    const region = detectGtasaRegion(folder.name);
    if (!region) {
      continue;
    }
    for (const file of folder.files) {
      if (isPs2SystemAssetFile(file.fileName)) {
        continue;
      }
      const slotMatch = /^([1-8]).*\.b$/i.exec(file.fileName);
      if (!slotMatch) {
        continue;
      }
      const slot = Number(slotMatch[1]);
      saves.push({
        id: `${folder.name}::${file.fileName}`,
        slot,
        folderName: folder.name,
        region,
        originalName: file.fileName,
        targetFileName: `GTASAsf${slot}.b`,
        sizeBytes: file.sizeBytes,
        data: file.data
      });
    }
  }

  saves.sort((a, b) => a.folderName.localeCompare(b.folderName) || a.slot - b.slot);

  return { header: scan.header, saves };
}
