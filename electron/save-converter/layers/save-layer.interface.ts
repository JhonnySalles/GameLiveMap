import {
  GtasaRegion,
  SaveCompatibilityStatus,
  SaveValidationReport
} from '../save-converter.types';
import { Ps2GenericFileEntry } from '../ps2-memory-card.parser';

export type GameSaveKey = 'gta3' | 'gtavc' | 'gtasa';

export interface SaveClassificationResult {
  status: SaveCompatibilityStatus;
  canConvert: boolean;
  versionIdHex: string;
  internalTitle?: string;
  message: string;
}

export interface SaveConversionOutput {
  output: Buffer;
  alreadyPcFormat: boolean;
  validation: SaveValidationReport;
}

export interface MatchedPs2Save {
  gameKey: GameSaveKey;
  gameTitle: string;
  jeanRopkeUrl: string;
  slot: number;
  region: GtasaRegion;
  targetFileName: string;
}

export interface GameSaveConverterLayer {
  readonly gameKey: GameSaveKey;
  readonly gameTitle: string;
  readonly targetPrefix: string;
  readonly jeanRopkeUrl: string;

  /**
   * Identifica se um arquivo dentro de uma pasta de Memory Card PS2 pertence a este jogo.
   */
  matchPs2File(file: Ps2GenericFileEntry): MatchedPs2Save | null;

  /**
   * Identifica se um arquivo avulso fora de Memory Card pertence a este jogo.
   */
  matchStandaloneBuffer(fileName: string, data: Buffer): boolean;

  /**
   * Infere o slot (1..8) a partir do nome do arquivo.
   */
  inferSlotFromFileName(fileName: string): number | null;

  /**
   * Formata o nome padrão do arquivo PC (ex.: GTASAsf1.b, GTAVCsf1.b, GTA3sf1.b).
   */
  formatTargetFileName(slot: number): string;

  /**
   * Classifica o buffer quanto à compatibilidade e formato atual (PS2 / PC / inválido).
   */
  classify(data: Buffer, region?: GtasaRegion): SaveClassificationResult;

  /**
   * Converte os bytes do save PS2 para o formato PC compatível com o JeanRopke.
   */
  convertToPc(data: Buffer): SaveConversionOutput;
}

