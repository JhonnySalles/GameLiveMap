export type GtasaRegion = 'NTSC-U' | 'PAL' | 'NTSC-J' | 'UNKNOWN';
export type SaveSourceKind = 'ps2-mc' | 'standalone-b';
export type SaveCompatibilityStatus =
  | 'ready-ps2-ntscu'
  | 'already-pc-v10'
  | 'unsupported-layout'
  | 'invalid';

export interface SaveValidationReport {
  valid: boolean;
  fileSize: number;
  blockCount: number;
  firstBlockOffset: number;
  versionIdHex: string;
  b0PayloadLen: number;
  b6PayloadLen: number;
  b16PayloadLen: number;
  b20PayloadLen: number;
  b24PayloadLen: number;
  varSpace: number;
  storedChecksum: number;
  computedChecksum: number;
  checksumValid: boolean;
  errors: string[];
}

export interface InspectedSaveSlot {
  id: string;
  slot: number | null;
  folderName: string;
  region: GtasaRegion;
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

export interface SaveConverterDesktopBridge {
  pickSaveFile: () => Promise<string | null>;
  inspectFile: (filePath: string) => Promise<SaveSourceInspection>;
  convertSaves: (payload: ConvertSaveRequest) => Promise<ConvertSaveResponse>;
  showItemInFolder: (targetPath: string) => Promise<boolean>;
  openGtaSaMap: () => Promise<boolean>;
  getPathForFile: (file: File) => string;
}

declare global {
  interface Window {
    saveConverterDesktop?: SaveConverterDesktopBridge;
  }
}

export const GTASAMAP_URL = 'https://jeanropke.github.io/GTASAMap/';

