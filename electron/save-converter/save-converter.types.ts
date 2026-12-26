export const PS2_MC_MAGIC = 'Sony PS2 Memory Card Format ';

export const GTASA_SAVE_SIZE = 202_752;
export const GTASA_BLOCK_MARKER = 'BLOCK';
export const GTASA_MIN_BLOCKS = 28;

export const GTASA_PS2_NTSC_U_B0_PAYLOAD = 328;
export const GTASA_PC_V10_B0_PAYLOAD = 312;

export const GTASA_PS2_NTSC_U_VAR_SPACE = 43_768;
export const GTASA_PC_V10_VAR_SPACE = 43_808;

export const GTASA_PC_V10_B6_PAYLOAD = 19_923;

export const GTASA_PS2_NTSC_U_B16_PAYLOAD = 1_936;
export const GTASA_PC_V10_B16_PAYLOAD = 1_940;

export const GTASA_PC_V10_B20_PAYLOAD = 104;
export const GTASA_PC_V10_B24_PAYLOAD = 4_764;

export const GTA3_PC_SAVE_SIZE = 201_820;
export const GTA3_PC_BLOCK_COUNT = 20;
export const GTA3_PC_SCR_OFFSET = 196;
export const GTA3_PC_SCRIPT_SPACE = 17_252;

export const GTAVC_PC_SAVE_SIZE = 201_828;
export const GTAVC_PC_BLOCK_COUNT = 23;
export const GTAVC_PC_SCRIPT_SPACE = 34_336;
export const GTAVC_PS2_SCRIPT_SPACE = 34_344;

export const GTA3_SAVE_FOLDERS: ReadonlyArray<{
  prefix: string;
  region: SaveRegion;
}> = [
  { prefix: 'BASLUS-20062', region: 'NTSC-U' },
  { prefix: 'BESLES-50330', region: 'PAL' },
  { prefix: 'BISLPM-65080', region: 'NTSC-J' },
  { prefix: 'BISLPS-25060', region: 'NTSC-J' }
];

export const GTAVC_SAVE_FOLDERS: ReadonlyArray<{
  prefix: string;
  region: SaveRegion;
}> = [
  { prefix: 'BASLUS-20552', region: 'NTSC-U' },
  { prefix: 'BESLES-51061', region: 'PAL' },
  { prefix: 'BISLPM-65488', region: 'NTSC-J' },
  { prefix: 'BISLPM-65624', region: 'NTSC-J' }
];

export const GTASA_SAVE_FOLDERS: ReadonlyArray<{
  prefix: string;
  region: GtasaRegion;
}> = [
  { prefix: 'BASLUS-20946', region: 'NTSC-U' },
  { prefix: 'BESLES-52541', region: 'PAL' },
  { prefix: 'BISLPM-65984', region: 'NTSC-J' }
];

export const GTA3MAP_URL = 'https://jeanropke.github.io/GTAIIIMap/';
export const GTAVCMAP_URL = 'https://jeanropke.github.io/GTAVCMap/';
export const GTASAMAP_URL = 'https://jeanropke.github.io/GTASAMap/';

export type GameSaveKey = 'gta3' | 'gtavc' | 'gtasa';
export type SaveRegion = 'NTSC-U' | 'PAL' | 'NTSC-J' | 'UNKNOWN';
export type GtasaRegion = SaveRegion;
export type SaveSourceKind = 'ps2-mc' | 'standalone-b';
export type SaveCompatibilityStatus =
  | 'ready-ps2-ntscu'
  | 'already-pc-v10'
  | 'ready-ps2'
  | 'already-pc'
  | 'unsupported-layout'
  | 'invalid';

export interface SaveValidationReport {
  valid: boolean;
  gameKey?: GameSaveKey;
  fileSize: number;
  blockCount: number;
  firstBlockOffset: number;
  versionIdHex: string;
  summaryText?: string;
  b0PayloadLen?: number;
  b6PayloadLen?: number;
  b16PayloadLen?: number;
  b20PayloadLen?: number;
  b24PayloadLen?: number;
  varSpace?: number;
  storedChecksum: number;
  computedChecksum: number;
  checksumValid: boolean;
  errors: string[];
}

export interface InspectedSaveSlot {
  id: string;
  gameKey: GameSaveKey;
  gameTitle: string;
  jeanRopkeUrl: string;
  slot: number | null;
  folderName: string;
  region: SaveRegion;
  originalName: string;
  targetFileName: string;
  sizeBytes: number;
  versionIdHex: string;
  status: SaveCompatibilityStatus;
  statusMessage: string;
  canConvert: boolean;
  selectedByDefault: boolean;
  targetExists: boolean;
  sameAsSource: boolean;
}

export interface SaveSourceInspection {
  ok: boolean;
  error?: string;
  sourcePath: string;
  sourceDir: string;
  sourceFileName: string;
  sourceKind: SaveSourceKind;
  memoryCardInfo?: {
    pageLen: number;
    pagesPerCluster: number;
    pagesPerBlock: number;
    clustersPerCard: number;
    allocOffset: number;
    allocEnd: number;
    rootDirCluster: number;
    hasEcc: boolean;
    fileSizeBytes: number;
  };
  slots: InspectedSaveSlot[];
}

export interface ConvertSaveRequest {
  sourcePath: string;
  selectedSlotIds: string[];
  overwriteExisting: boolean;
  overrideSlotForStandalone?: number;
}

export interface ConversionResultItem {
  id: string;
  gameKey: GameSaveKey;
  gameTitle: string;
  jeanRopkeUrl: string;
  slot: number | null;
  originalName: string;
  outputFileName: string;
  outputPath: string;
  ok: boolean;
  alreadyPcFormat: boolean;
  overwritten: boolean;
  usedSuffix: boolean;
  validation?: SaveValidationReport;
  message: string;
  error?: string;
}

export interface ConvertSaveResponse {
  ok: boolean;
  sourceDir: string;
  results: ConversionResultItem[];
  error?: string;
}
