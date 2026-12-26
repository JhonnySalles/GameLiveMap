import { Ps2GenericFileEntry } from '../ps2-memory-card.parser';
import { GameSaveKey } from '../save-converter.types';
import { Gta3SaveLayer } from './gta3.layer';
import { GtasaSaveLayer } from './gtasa.layer';
import { GtavcSaveLayer } from './gtavc.layer';
import { GameSaveConverterLayer, MatchedPs2Save } from './save-layer.interface';

const gta3Layer = new Gta3SaveLayer();
const gtavcLayer = new GtavcSaveLayer();
const gtasaLayer = new GtasaSaveLayer();

export const GAME_SAVE_LAYERS: ReadonlyArray<GameSaveConverterLayer> = [
  gta3Layer,
  gtavcLayer,
  gtasaLayer
];

export function getLayerByKey(gameKey: GameSaveKey): GameSaveConverterLayer | undefined {
  return GAME_SAVE_LAYERS.find((layer) => layer.gameKey === gameKey);
}

export function findMatchingPs2Layer(file: Ps2GenericFileEntry): {
  layer: GameSaveConverterLayer;
  match: MatchedPs2Save;
} | null {
  for (const layer of GAME_SAVE_LAYERS) {
    const match = layer.matchPs2File(file);
    if (match) {
      return { layer, match };
    }
  }
  return null;
}

export function findMatchingStandaloneLayer(
  fileName: string,
  data: Buffer
): GameSaveConverterLayer | null {
  for (const layer of GAME_SAVE_LAYERS) {
    if (layer.matchStandaloneBuffer(fileName, data)) {
      return layer;
    }
  }
  return null;
}

