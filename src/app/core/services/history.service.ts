import { Injectable, inject, signal } from '@angular/core';
import {
  GameProfile,
  createDefaultAlertConfig,
  createDefaultScannerConfig
} from '../models/game-profile.model';
import {
  WorldDimensions,
  createDefaultCalibrationConfig,
  createDefaultMemoryConfig
} from '../models/telemetry.model';
import { LoggerService } from './logger.service';

const STORAGE_KEY = 'gamelivemap.profiles.v1';

@Injectable({ providedIn: 'root' })
export class HistoryService {
  private readonly logger = inject(LoggerService);
  readonly profiles = signal<GameProfile[]>(this.loadFromLocalStorage());

  constructor() {
    void this.syncFromDesktopDisk();
  }

  private loadFromLocalStorage(): GameProfile[] {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        return [];
      }
      const parsed = JSON.parse(raw) as GameProfile[];
      return Array.isArray(parsed) ? parsed.map((p) => this.normalizeProfile(p)) : [];
    } catch (err) {
      this.logger.warn('HistoryService', 'Falha ao ler historico do localStorage', {
        error: err instanceof Error ? err.message : String(err)
      });
      return [];
    }
  }

  private async syncFromDesktopDisk(): Promise<void> {
    if (typeof window === 'undefined' || !window.gameLiveMapDesktop?.loadProfiles) {
      return;
    }
    try {
      const diskProfiles = await window.gameLiveMapDesktop.loadProfiles();
      if (Array.isArray(diskProfiles) && diskProfiles.length > 0) {
        const normalized = diskProfiles.map((p) => this.normalizeProfile(p));
        this.profiles.set(normalized);
        localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
      }
    } catch (err) {
      this.logger.warn('HistoryService', 'Falha ao sincronizar historico do disco desktop', {
        error: err instanceof Error ? err.message : String(err)
      });
    }
  }

  private persist(list: GameProfile[]): void {
    this.profiles.set(list);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
    } catch (err) {
      this.logger.warn('HistoryService', 'Erro de quota ao gravar historico no localStorage', {
        error: err instanceof Error ? err.message : String(err)
      });
    }
    if (typeof window !== 'undefined' && window.gameLiveMapDesktop?.saveProfiles) {
      void window.gameLiveMapDesktop.saveProfiles(list).catch((err) => {
        this.logger.captureException(err, 'HistoryService:saveProfiles');
      });
    }
  }

  saveProfile(profile: GameProfile): GameProfile {
    const cleanTitle = (profile.title ?? '').trim() || profile.mapUrl;
    const now = Date.now();
    const existingIndex = this.profiles().findIndex((p) => p.id === profile.id);
    const cloned = this.normalizeProfile(structuredClone(profile));
    delete cloned.emulator;
    delete cloned.host;
    delete cloned.port;
    delete cloned.executablePath;

    const saved: GameProfile = {
      ...cloned,
      title: cleanTitle,
      updatedAt: now
    };

    const next = [...this.profiles()];
    if (existingIndex >= 0) {
      next[existingIndex] = saved;
    } else {
      next.unshift(saved);
    }
    this.persist(next);
    return saved;
  }

  saveAsNew(profile: GameProfile): GameProfile {
    const copy: GameProfile = {
      ...structuredClone(profile),
      id: `profile-${Date.now()}`
    };
    return this.saveProfile(copy);
  }

  deleteProfile(id: string): void {
    this.persist(this.profiles().filter((p) => p.id !== id));
  }

  exportJson(): string {
    return JSON.stringify(this.profiles(), null, 2);
  }

  importJson(rawJson: string): number {
    const parsed = JSON.parse(rawJson) as GameProfile[];
    if (!Array.isArray(parsed)) {
      throw new Error('Formato inválido: esperado um array JSON de perfis.');
    }
    const normalized = parsed.map((p) => this.normalizeProfile(p));
    const merged = [...normalized, ...this.profiles().filter((p) => !normalized.some((n) => n.id === p.id))];
    this.persist(merged);
    return normalized.length;
  }

  normalizeProfile(profile: Partial<GameProfile>): GameProfile {
    const alertDefaults = createDefaultAlertConfig();
    const memDefaults = createDefaultMemoryConfig();
    const calDefaults = createDefaultCalibrationConfig();
    const scanDefaults = createDefaultScannerConfig();

    const rawWd = profile.worldDimensions;
    let worldDimensions: WorldDimensions | undefined;
    if (
      rawWd &&
      Number.isFinite(Number(rawWd.minX)) &&
      Number.isFinite(Number(rawWd.maxX)) &&
      Number.isFinite(Number(rawWd.minY)) &&
      Number.isFinite(Number(rawWd.maxY))
    ) {
      const minX = Number(rawWd.minX);
      const maxX = Number(rawWd.maxX);
      const minY = Number(rawWd.minY);
      const maxY = Number(rawWd.maxY);
      worldDimensions = {
        minX,
        maxX,
        minY,
        maxY,
        width: maxX - minX,
        height: maxY - minY,
        ...(rawWd.ySouthPositive === true ? { ySouthPositive: true } : {})
      };
    }

    const rawCal = profile.calibration;
    const numOr = (v: unknown, fallback: number): number => {
      if (typeof v === 'number' && Number.isFinite(v)) {
        return v;
      }
      if (typeof v === 'string') {
        const cleaned = v.trim().replace(',', '.');
        if (cleaned !== '') {
          const parsed = Number(cleaned);
          if (Number.isFinite(parsed)) {
            return parsed;
          }
        }
      }
      return fallback;
    };

    const normalized: GameProfile = {
      id: String(profile.id || `profile-${Date.now()}`),
      title: String(profile.title ?? ''),
      mapUrl: String(profile.mapUrl ?? ''),
      provider: String(profile.provider ?? ''),
      ...(profile.emulator ? { emulator: profile.emulator } : {}),
      ...(profile.host !== undefined ? { host: profile.host } : {}),
      ...(typeof profile.port === 'number' && Number.isFinite(profile.port) ? { port: profile.port } : {}),
      ...(profile.executablePath !== undefined ? { executablePath: profile.executablePath } : {}),
      ...(profile.gameId !== undefined ? { gameId: String(profile.gameId) } : {}),
      ...(profile.gameHash !== undefined ? { gameHash: String(profile.gameHash) } : {}),
      ...(profile.presetId !== undefined ? { presetId: String(profile.presetId) } : {}),
      ...(worldDimensions ? { worldDimensions } : {}),
      ...(typeof profile.autoFitWorldBounds === 'boolean'
        ? { autoFitWorldBounds: profile.autoFitWorldBounds }
        : {}),
      playerIconId: profile.playerIconId || 'arrow-cyan',
      keepIconVisible: Boolean(profile.keepIconVisible),
      memoryConfig: {
        ...memDefaults,
        ...(profile.memoryConfig ?? {}),
        isPointer:
          typeof profile.memoryConfig?.isPointer === 'boolean'
            ? profile.memoryConfig.isPointer
            : memDefaults.isPointer,
        pollIntervalMs: numOr(profile.memoryConfig?.pollIntervalMs, memDefaults.pollIntervalMs)
      },
      calibration: {
        ...calDefaults,
        ...(rawCal ?? {}),
        scaleX: numOr(rawCal?.scaleX, calDefaults.scaleX),
        scaleY: numOr(rawCal?.scaleY, calDefaults.scaleY),
        baseGameX: numOr(rawCal?.baseGameX, calDefaults.baseGameX),
        baseGameY: numOr(rawCal?.baseGameY, calDefaults.baseGameY),
        baseMapX: numOr(rawCal?.baseMapX, calDefaults.baseMapX),
        baseMapY: numOr(rawCal?.baseMapY, calDefaults.baseMapY),
        adjustOffsetX: numOr(rawCal?.adjustOffsetX, calDefaults.adjustOffsetX),
        adjustOffsetY: numOr(rawCal?.adjustOffsetY, calDefaults.adjustOffsetY)
      },
      alerts: {
        enableProximityAlerts:
          profile.alerts?.enableProximityAlerts ?? alertDefaults.enableProximityAlerts,
        onlyActiveMarkers: profile.alerts?.onlyActiveMarkers ?? alertDefaults.onlyActiveMarkers,
        radiusDistance:
          typeof profile.alerts?.radiusDistance === 'number' &&
          Number.isFinite(profile.alerts.radiusDistance)
            ? Math.max(10, Math.min(2000, Math.round(profile.alerts.radiusDistance)))
            : typeof profile.alerts?.radiusPx === 'number' &&
                Number.isFinite(profile.alerts.radiusPx)
              ? Math.max(20, Math.min(600, Math.round(profile.alerts.radiusPx * 2.4)))
              : alertDefaults.radiusDistance
      },
      scannerConfig: {
        startHex: profile.scannerConfig?.startHex ?? scanDefaults.startHex,
        endHex: profile.scannerConfig?.endHex ?? scanDefaults.endHex,
        exactValue: profile.scannerConfig?.exactValue ?? scanDefaults.exactValue
      },
      ...(profile.testCoords
        ? {
            testCoords: {
              mapX: String(profile.testCoords.mapX ?? '0'),
              mapY: String(profile.testCoords.mapY ?? '0')
            }
          }
        : {}),
      updatedAt: numOr(profile.updatedAt, Date.now())
    };

    return normalized;
  }
}

