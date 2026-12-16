import { Injectable, inject, signal } from '@angular/core';
import { GameProfile } from '../models/game-profile.model';
import {
  GamePresetManifest,
  extractPresetHashList,
  normalizeProviderKey
} from '../models/game-preset.model';
import { WorldDimensions, createDefaultMemoryConfig } from '../models/telemetry.model';
import { LoggerService } from './logger.service';

const LOCAL_PRESETS_KEY = 'gamelivemap.game_presets.v1';

function normalizeGameCode(id?: string): string {
  return (id || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
}

@Injectable({ providedIn: 'root' })
export class GamePresetService {
  private readonly logger = inject(LoggerService);
  readonly presets = signal<GamePresetManifest[]>([]);

  constructor() {
    void this.refreshPresets();
  }

  async refreshPresets(): Promise<GamePresetManifest[]> {
    if (typeof window !== 'undefined' && window.gameLiveMapDesktop?.listGamePresets) {
      try {
        const list = await window.gameLiveMapDesktop.listGamePresets();
        const normalized = Array.isArray(list) ? list.map((p) => this.normalizeManifest(p)) : [];
        this.presets.set(normalized);
        return normalized;
      } catch (err) {
        this.logger.warn('GamePresetService', 'Falha ao listar presets via desktop bridge; usando fallback', {
          error: err instanceof Error ? err.message : String(err)
        });
      }
    }

    // Fallback Web / Mobile: carrega presets padrão + localStorage
    const map = new Map<string, GamePresetManifest>();
    for (const assetFile of [
      'SLUS-00106.json',
      'SLUS-00789.json',
      'SLUS-20062.json',
      'SLUS-20552.json',
      'SLES-54135.json',
      'SLUS-21590.json',
      'SLUS-20946.json'
    ]) {
      try {
        const resp = await fetch(`assets/game-presets/${assetFile}`);
        if (resp.ok) {
          const builtin = this.normalizeManifest((await resp.json()) as GamePresetManifest, 'builtin');
          map.set(builtin.id, builtin);
        }
      } catch {
        // Ignora caso offline
      }
    }

    for (const userPreset of this.loadLocalPresets()) {
      map.set(userPreset.id, userPreset);
    }

    const merged = [...map.values()];
    this.presets.set(merged);
    return merged;
  }

  findMatchingPreset(params: {
    gameHash?: string;
    gameId?: string;
    gameTitle?: string;
  }): GamePresetManifest | null {
    const list = this.presets();
    if (list.length === 0) {
      return null;
    }

    const hash = (params.gameHash || '').trim().toLowerCase();
    if (hash) {
      const byHash = list.find((p) => extractPresetHashList(p.hashes).includes(hash));
      if (byHash) {
        return byHash;
      }
    }

    const code = normalizeGameCode(params.gameId);
    if (code) {
      const byCode = list.find(
        (p) =>
          normalizeGameCode(p.gameId) === code ||
          normalizeGameCode(p.hashes?.elfName) === code
      );
      if (byCode) {
        return byCode;
      }
    }

    const title = (params.gameTitle || params.gameId || '').trim().toLowerCase();
    if (title) {
      const byExact = list.find((p) => p.title.trim().toLowerCase() === title);
      if (byExact) {
        return byExact;
      }
      const byIncludes = list.find((p) => {
        const presetTitle = p.title.trim().toLowerCase();
        return title.includes(presetTitle) || presetTitle.includes(title);
      });
      if (byIncludes) {
        return byIncludes;
      }
    }

    return null;
  }

  buildManifestFromProfile(
    profile: GameProfile,
    existing?: GamePresetManifest | null
  ): GamePresetManifest {
    const world: WorldDimensions = profile.worldDimensions ??
      existing?.worldDimensions ?? {
        minX: -2000,
        maxX: 2000,
        minY: -2000,
        maxY: 2000,
        width: 4000,
        height: 4000
      };

    const providerKey = normalizeProviderKey(profile.mapUrl || profile.provider);
    const mapCalibrations = {
      ...(existing?.mapCalibrations ?? {}),
      [providerKey]: structuredClone(profile.calibration)
    };

    const hash = (profile.gameHash || '').trim().toLowerCase();
    const hashes = {
      ...(existing?.hashes ?? {}),
      ...(hash ? { pcsx2Uuid: existing?.hashes?.pcsx2Uuid || hash, crc32: existing?.hashes?.crc32 || hash } : {})
    };

    const cleanGameId = (profile.gameId ?? '').trim() || existing?.gameId || 'CUSTOM';
    return {
      schemaVersion: 1,
      id: existing?.id || profile.presetId || cleanGameId.toLowerCase(),
      title: profile.title.trim() || existing?.title || cleanGameId,
      gameId: cleanGameId,
      version: existing?.version,
      platform: existing?.platform || (profile.emulator === 'pcsx2' ? 'PS2' : undefined),
      emulator:
        !profile.emulator || profile.emulator === 'none'
          ? (existing?.emulator ?? 'pcsx2')
          : profile.emulator,
      hashes,
      memoryConfig: structuredClone(profile.memoryConfig),
      worldDimensions: {
        ...existing?.worldDimensions,
        ...world,
        width: world.maxX - world.minX,
        height: world.maxY - world.minY
      },
      defaultMapUrl: profile.mapUrl || existing?.defaultMapUrl,
      recommendedMaps: existing?.recommendedMaps,
      mapCalibrations,
      notes: existing?.notes,
      updatedAt: Date.now()
    };
  }

  async savePresetToFolder(manifest: GamePresetManifest): Promise<{ ok: boolean; fileName?: string; error?: string }> {
    const normalized = this.normalizeManifest(manifest, 'user');
    if (typeof window !== 'undefined' && window.gameLiveMapDesktop?.saveGamePreset) {
      const res = await window.gameLiveMapDesktop.saveGamePreset(normalized);
      await this.refreshPresets();
      return res;
    }

    const local = this.loadLocalPresets().filter((p) => p.id !== normalized.id);
    local.unshift(normalized);
    this.saveLocalPresets(local);
    await this.refreshPresets();
    return { ok: true, fileName: `${normalized.gameId || normalized.id}.json` };
  }

  async importPresetJson(rawJson: string): Promise<GamePresetManifest> {
    const parsed = JSON.parse(rawJson) as Partial<GamePresetManifest>;
    if (!parsed || typeof parsed !== 'object' || typeof parsed.title !== 'string' || !parsed.memoryConfig) {
      throw new Error('JSON inválido: esperado um preset de jogo com "title" e "memoryConfig".');
    }
    const normalized = this.normalizeManifest(parsed as GamePresetManifest, 'user');
    const res = await this.savePresetToFolder(normalized);
    if (!res.ok) {
      throw new Error(res.error || 'Falha ao salvar preset importado.');
    }
    return normalized;
  }

  async openPresetsFolder(): Promise<string | null> {
    if (typeof window !== 'undefined' && window.gameLiveMapDesktop?.openGamePresetsFolder) {
      return window.gameLiveMapDesktop.openGamePresetsFolder();
    }
    return null;
  }

  private normalizeManifest(
    raw: Partial<GamePresetManifest>,
    defaultSource: 'builtin' | 'user' = 'builtin'
  ): GamePresetManifest {
    const memDefaults = createDefaultMemoryConfig();
    const minX = Number.isFinite(Number(raw.worldDimensions?.minX)) ? Number(raw.worldDimensions!.minX) : -2000;
    const maxX = Number.isFinite(Number(raw.worldDimensions?.maxX)) ? Number(raw.worldDimensions!.maxX) : 2000;
    const minY = Number.isFinite(Number(raw.worldDimensions?.minY)) ? Number(raw.worldDimensions!.minY) : -2000;
    const maxY = Number.isFinite(Number(raw.worldDimensions?.maxY)) ? Number(raw.worldDimensions!.maxY) : 2000;

    return {
      schemaVersion: 1,
      id: String(raw.id || raw.gameId || raw.title || `preset-${Date.now()}`),
      title: String(raw.title || 'Jogo sem título'),
      gameId: String(raw.gameId || ''),
      version: raw.version,
      platform: raw.platform,
      emulator: raw.emulator ?? 'pcsx2',
      hashes: raw.hashes ?? {},
      memoryConfig: {
        ...memDefaults,
        ...(raw.memoryConfig ?? {})
      },
      worldDimensions: {
        ...(raw.worldDimensions ?? {}),
        minX,
        maxX,
        minY,
        maxY,
        width: maxX - minX,
        height: maxY - minY
      },
      defaultMapUrl: raw.defaultMapUrl,
      recommendedMaps: raw.recommendedMaps,
      mapCalibrations: raw.mapCalibrations,
      author: raw.author,
      notes: raw.notes,
      updatedAt: raw.updatedAt,
      source: raw.source ?? defaultSource,
      fileName: raw.fileName
    };
  }

  private loadLocalPresets(): GamePresetManifest[] {
    try {
      const raw = localStorage.getItem(LOCAL_PRESETS_KEY);
      if (!raw) {
        return [];
      }
      const parsed = JSON.parse(raw) as GamePresetManifest[];
      return Array.isArray(parsed) ? parsed.map((p) => this.normalizeManifest(p, 'user')) : [];
    } catch (err) {
      this.logger.warn('GamePresetService', 'Falha ao carregar presets locais do localStorage', {
        error: err instanceof Error ? err.message : String(err)
      });
      return [];
    }
  }

  private saveLocalPresets(list: GamePresetManifest[]): void {
    try {
      localStorage.setItem(LOCAL_PRESETS_KEY, JSON.stringify(list));
    } catch (err) {
      this.logger.warn('GamePresetService', 'Falha ao salvar presets locais no localStorage', {
        error: err instanceof Error ? err.message : String(err)
      });
    }
  }
}

