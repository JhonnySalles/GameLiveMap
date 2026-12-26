import {
  classifyGtavcSave,
  convertGtavcPs2ToPc,
  inferGtavcSlotFromFileName,
  isGtavcSaveBuffer
} from '../gtavc-save.converter';
import {
  GTAVCMAP_URL,
  GTAVC_SAVE_FOLDERS,
  SaveRegion
} from '../save-converter.types';
import { Ps2GenericFileEntry, isPs2SystemAssetFile } from '../ps2-memory-card.parser';
import {
  GameSaveConverterLayer,
  MatchedPs2Save,
  SaveClassificationResult,
  SaveConversionOutput
} from './save-layer.interface';

function detectRegion(folderName: string): SaveRegion | null {
  const upper = folderName.toUpperCase();
  const hit = GTAVC_SAVE_FOLDERS.find((f) => upper.startsWith(f.prefix));
  return hit ? hit.region : null;
}

export class GtavcSaveLayer implements GameSaveConverterLayer {
  readonly gameKey = 'gtavc' as const;
  readonly gameTitle = 'Grand Theft Auto: Vice City';
  readonly targetPrefix = 'GTAVCsf';
  readonly jeanRopkeUrl = GTAVCMAP_URL;

  matchPs2File(file: Ps2GenericFileEntry): MatchedPs2Save | null {
    if (isPs2SystemAssetFile(file.fileName)) {
      return null;
    }

    const slot = this.inferSlotFromFileName(file.fileName);
    if (!slot) {
      return null;
    }

    const folderRegion = detectRegion(file.folderName);
    if (!folderRegion && !isGtavcSaveBuffer(file.data)) {
      return null;
    }

    if (folderRegion && !isGtavcSaveBuffer(file.data)) {
      return null;
    }

    return {
      gameKey: this.gameKey,
      gameTitle: this.gameTitle,
      jeanRopkeUrl: this.jeanRopkeUrl,
      slot,
      region: folderRegion ?? 'NTSC-U',
      targetFileName: this.formatTargetFileName(slot)
    };
  }

  matchStandaloneBuffer(_fileName: string, data: Buffer): boolean {
    return isGtavcSaveBuffer(data);
  }

  inferSlotFromFileName(fileName: string): number | null {
    return inferGtavcSlotFromFileName(fileName);
  }

  formatTargetFileName(slot: number): string {
    return `${this.targetPrefix}${slot}.b`;
  }

  classify(data: Buffer): SaveClassificationResult {
    return classifyGtavcSave(data);
  }

  convertToPc(data: Buffer): SaveConversionOutput {
    return convertGtavcPs2ToPc(data);
  }
}

