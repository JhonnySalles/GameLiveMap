import { Injectable, signal } from '@angular/core';
import { MapSource } from '../models/map-source.model';

const DEFAULT_MAPS: MapSource[] = [
  {
    id: 'jeanropke-gta3',
    name: 'GTA III — Liberty City (JeanRopke)',
    game: 'Grand Theft Auto III',
    provider: 'JeanRopke (MapLibre)',
    url: 'https://jeanropke.github.io/GTAIIIMap/',
    description: 'Mapa interativo baseado em MapLibre com pacotes ocultos, rampas, missões e colecionáveis.'
  },
  {
    id: 'mapgenie-gta3',
    name: 'GTA III — Liberty City (MapGenie)',
    game: 'Grand Theft Auto III',
    provider: 'MapGenie',
    url: 'https://mapgenie.io/grand-theft-auto-3/maps/liberty-city',
    description: 'Mapa interativo completo do MapGenie com filtros de itens e locais.'
  }
];

@Injectable({ providedIn: 'root' })
export class MapCatalogService {
  readonly maps = signal<MapSource[]>(DEFAULT_MAPS);
  readonly selectedMapId = signal<string>(DEFAULT_MAPS[0].id);

  addCustomMap(name: string, url: string): MapSource {
    const entry: MapSource = {
      id: `custom-${Date.now()}`,
      name: name.trim(),
      game: 'Personalizado',
      provider: 'URL Externa',
      url: url.trim(),
      description: 'Mapa interativo adicionado pelo usuário.',
      isCustom: true
    };
    this.maps.update((list) => [...list, entry]);
    this.selectedMapId.set(entry.id);
    return entry;
  }
}

