import {
  classifyGtasaSave,
  convertPs2SaveToPcV10,
  inferSlotFromFileName as inferGtasaSlot
} from '../gtasa-save.converter';
import {
  GTASA_BLOCK_MARKER,
  GTASA_MIN_BLOCKS,
  GTASA_SAVE_SIZE,
  GtasaRegion
} from '../save-converter.types';
import { Ps2GenericFileEntry, isPs2SystemAssetFile } from '../ps2-memory-card.parser';
import {
  GameSaveConverterLayer,
  MatchedPs2Save,
  SaveClassificationResult,
  SaveConversionOutput
} from './save-layer.interface';

const GTASA_FOLDERS: ReadonlyArray<{ prefix: string; region: GtasaRegion }> = [
  { prefix: 'BASLUS-20946', region: 'NTSC-U' },
  { prefix: 'BESLES-52541', region: 'PAL' },
  { prefix: 'BISLPM-65984', region: 'NTSC-J' }
];

const BLOCK_MARKER = Buffer.from(GTASA_BLOCK_MARKER, 'ascii');

export class GtasaSaveLayer implements GameSaveConverterLayer {
  readonly gameKey = 'gtasa' as const;
  readonly gameTitle = 'Grand Theft Auto: San Andreas';
  readonly targetPrefix = 'GTASAsf';
  readonly jeanRopkeUrl = 'https://jeanropke.github.io/GTASAMap/';

  matchPs2File(file: Ps2GenericFileEntry): MatchedPs2Save | null {
    if (isPs2SystemAssetFile(file.fileName)) {
      return null;
    }
    const upperFolder = file.folderName.toUpperCase();
    const matchedFolder = GTASA_FOLDERS.find((f) => upperFolder.startsWith(f.prefix));
    if (!matchedFolder) {
      return null;
    }
    const slotMatch = /^([1-8]).*\.b$/i.exec(file.fileName);
    if (!slotMatch) {
      return null;
    }
    const slot = Number(slotMatch[1]);
    return {
      gameKey: this.gameKey,
      gameTitle: this.gameTitle,
      jeanRopkeUrl: this.jeanRopkeUrl,
      slot,
      region: matchedFolder.region,
      targetFileName: this.formatTargetFileName(slot)
    };
  }

  matchStandaloneBuffer(_fileName: string, data: Buffer): boolean {
    if (data.length !== GTASA_SAVE_SIZE) {
      return false;
    }
    let count = 0;
    let pos = 0;
    while (count < GTASA_MIN_BLOCKS && pos <= data.length - 5) {
      const idx = data.indexOf(BLOCK_MARKER, pos);
      if (idx === -1) {
        break;
      }
      if (count === 0 && idx !== 0) {
        return false;
      }
      count++;
      pos = idx + 5;
    }
    return count >= GTASA_MIN_BLOCKS;
  }

  inferSlotFromFileName(fileName: string): number | null {
    return inferGtasaSlot(fileName);
  }

  formatTargetFileName(slot: number): string {
    return `${this.targetPrefix}${slot}.b`;
  }

  classify(data: Buffer): SaveClassificationResult {
    const res = classifyGtasaSave(data);
    return {
      status: res.status,
      canConvert: res.canConvert,
      versionIdHex: res.versionIdHex,
      message: res.message
    };
  }

  convertToPc(data: Buffer): SaveConversionOutput {
    const res = convertPs2SaveToPcV10(data);
    return {
      output: res.output,
      alreadyPcFormat: res.alreadyPcFormat,
      validation: {
        ...res.validation,
        gameKey: this.gameKey,
        summaryText: `${res.validation.blockCount} blocos • B0=${res.validation.b0PayloadLen} • B6=${res.validation.b6PayloadLen} • B16=${res.validation.b16PayloadLen} • var_space=${res.validation.varSpace}`
      }
    };
  }
}

