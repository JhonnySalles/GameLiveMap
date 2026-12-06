import { Injectable, signal } from '@angular/core';
import { GameProfile, createDefaultAlertConfig } from '../models/game-profile.model';

const STORAGE_KEY = 'gamelivemap.profiles.v1';

@Injectable({ providedIn: 'root' })
export class HistoryService {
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
    } catch {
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
    } catch {
      // Fallback silencioso para localStorage
    }
  }

  private persist(list: GameProfile[]): void {
    this.profiles.set(list);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
    } catch {
      // Ignora erro de quota
    }
    if (typeof window !== 'undefined' && window.gameLiveMapDesktop?.saveProfiles) {
      void window.gameLiveMapDesktop.saveProfiles(list);
    }
  }

  saveProfile(profile: GameProfile): GameProfile {
    const cleanTitle = profile.title.trim() || profile.mapUrl;
    const now = Date.now();
    const existingIndex = this.profiles().findIndex((p) => p.id === profile.id);
    const saved: GameProfile = {
      ...structuredClone(profile),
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

  private normalizeProfile(profile: GameProfile): GameProfile {
    const defaults = createDefaultAlertConfig();
    return {
      ...profile,
      alerts: {
        enableProximityAlerts: profile.alerts?.enableProximityAlerts ?? defaults.enableProximityAlerts,
        onlyActiveMarkers: profile.alerts?.onlyActiveMarkers ?? defaults.onlyActiveMarkers,
        radiusPx:
          typeof profile.alerts?.radiusPx === 'number' && Number.isFinite(profile.alerts.radiusPx)
            ? profile.alerts.radiusPx
            : defaults.radiusPx
      }
    };
  }
}

