import {
  classifyGta3Save,
  convertGta3Ps2ToPc,
  inferGta3SlotFromFileName,
  isGta3SaveBuffer
} from '../gta3-save.converter';
import {
  GTA3MAP_URL,
  GTA3_SAVE_FOLDERS,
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
  const hit = GTA3_SAVE_FOLDERS.find((f) => upper.startsWith(f.prefix));
  return hit ? hit.region : null;
}

export class Gta3SaveLayer implements GameSaveConverterLayer {
  readonly gameKey = 'gta3' as const;
  readonly gameTitle = 'Grand Theft Auto III';
  readonly targetPrefix = 'GTA3sf';
  readonly jeanRopkeUrl = GTA3MAP_URL;

  matchPs2File(file: Ps2GenericFileEntry): MatchedPs2Save | null {
    if (isPs2SystemAssetFile(file.fileName)) {
      return null;
    }

    const slot = this.inferSlotFromFileName(file.fileName);
    if (!slot) {
      return null;
    }

    const folderRegion = detectRegion(file.folderName);
    if (!folderRegion && !isGta3SaveBuffer(file.data)) {
      return null;
    }

    if (folderRegion && !isGta3SaveBuffer(file.data)) {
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
    return isGta3SaveBuffer(data);
  }

  inferSlotFromFileName(fileName: string): number | null {
    return inferGta3SlotFromFileName(fileName);
  }

  formatTargetFileName(slot: number): string {
    return `${this.targetPrefix}${slot}.b`;
  }

  classify(data: Buffer): SaveClassificationResult {
    return classifyGta3Save(data);
  }

  convertToPc(data: Buffer): SaveConversionOutput {
    return convertGta3Ps2ToPc(data);
  }
}

