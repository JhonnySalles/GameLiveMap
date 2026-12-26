import { Component, OnDestroy, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  GamePresetManifest,
  ProviderMapPreset,
  normalizeProviderKey
} from '../../core/models/game-preset.model';
import {
  GameProfile,
  PLAYER_ICONS,
  PlayerIconOption,
  QUICK_MAP_PRESETS,
  QuickMapPreset,
  createInitialProfile
} from '../../core/models/game-profile.model';
import {
  CalibrationConfig,
  EmulatorType,
  MapGeoBounds,
  MemoryConfig,
  ScanCondition,
  WorldDimensions,
  computeCalibrationFromBounds,
  computeRadiusMapDeltas,
  computeScaleFromTwoPoints,
  isPlaceholderGlobalMercatorBounds,
  projectGameToMap,
  stepScaleValue
} from '../../core/models/telemetry.model';
import { GamePresetService } from '../../core/services/game-preset.service';
import { HistoryService } from '../../core/services/history.service';
import { LoggerService } from '../../core/services/logger.service';
import {
  EmulatorBridgeService,
  MapEngineInfo,
  NearbyMapMarker,
  OpenWindowProcess,
  PlatformService
} from '../../core/services/platform.service';
import { HelpModalComponent } from '../help-modal/help-modal.component';

const DRAWER_WIDTH_PX = 410;
const PROXIMITY_CHECK_INTERVAL_MS = 700;
const PROXIMITY_CAROUSEL_INTERVAL_MS = 10000;
const FALLBACK_ALERT_COLOR = '#facc15';

@Component({
  selector: 'app-map-hub',
  standalone: true,
  imports: [FormsModule, HelpModalComponent],
  templateUrl: './map-hub.component.html',
  styleUrl: './map-hub.component.scss'
})
export class MapHubComponent implements OnDestroy {
  private readonly historyService = inject(HistoryService);
  private readonly platformService = inject(PlatformService);
  private readonly logger = inject(LoggerService);
  readonly presetService = inject(GamePresetService);
  readonly bridge = inject(EmulatorBridgeService);

  readonly drawerOpen = signal<boolean>(false);
  readonly historyTabOpen = signal<boolean>(false);
  readonly helpOpen = signal<boolean>(false);
  readonly isDraggingJson = signal<boolean>(false);
  readonly selectedPresetId = signal<string>('');
  readonly openWindowsVisible = signal<boolean>(false);
  readonly openWindowsLoading = signal<boolean>(false);
  readonly openWindows = signal<OpenWindowProcess[]>([]);
  readonly presets = QUICK_MAP_PRESETS;
  readonly gamePresets = this.presetService.presets;
  readonly playerIcons = PLAYER_ICONS;
  readonly history = this.historyService.profiles;
  readonly platform = this.platformService.platform;
  readonly isDesktop = this.platformService.isDesktop;
  readonly isMobileAndroid = this.platformService.isMobileAndroid;

  readonly mobileDrawerDragX = signal<number>(0);
  readonly mobileDrawerDragging = signal<boolean>(false);
  private mobileDrawerTouchStartX: number | null = null;
  private mobileDrawerTouchStartY: number | null = null;
  private mobileDrawerSwipeActive = false;
  private androidBackListener: ((event: Event) => void) | null = null;
  private androidPopStateListener: (() => void) | null = null;
  private mobileHistoryStateActive = false;

  readonly activeProfile = signal<GameProfile>(createInitialProfile());
  readonly mapLoaded = signal<boolean>(false);
  readonly hasPlottedMarker = signal<boolean>(false);
  readonly lastPlottedMapPos = signal<{ mapX: number; mapY: number } | null>(null);
  readonly nearbyMarkers = signal<NearbyMapMarker[]>([]);
  readonly activeProximityMarker = signal<NearbyMapMarker | null>(null);
  readonly proximityPillFading = signal<boolean>(false);
  readonly webProximityDismissed = signal<boolean>(false);
  readonly mapEngineInfo = signal<MapEngineInfo>({ detected: false, engine: 'none' });
  readonly testCoordX = signal<string>('0');
  readonly testCoordY = signal<string>('0');
  readonly feedbackMessage = signal<string>('');
  readonly feedbackBorderColor = signal<string>('');
  readonly unmarkingActive = signal<boolean>(false);
  readonly unmarkingDone = signal<number>(0);
  readonly unmarkingTotal = signal<number>(0);
  readonly unmarkOnlyVisibleCategories = signal<boolean>(false);
  private unmarkingCancelled = false;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private radiusCheckTimer: ReturnType<typeof setTimeout> | null = null;
  private carouselTimer: ReturnType<typeof setInterval> | null = null;
  private pillFadeTimer: ReturnType<typeof setTimeout> | null = null;
  private historyDragStartX: number | null = null;
  private historyDragHandled = false;
  private lastProximityCheckMs = 0;
  private proximityCheckPending = false;
  private queuedImmediateCheck: { mapX: number; mapY: number } | null = null;
  private carouselOrderIds: string[] = [];
  private carouselActiveId: string | null = null;
  private pendingPillItem: NearbyMapMarker | null = null;
  private proximityBannerDismissed = false;
  private preserveRestoredTestCoords = false;
  private calibrationOrigin: 'default' | 'preset' | 'history' = 'default';
  private pendingPresetCenterFromBounds = false;

  // Campos auxiliares do Scanner de Memória (item 1.5)
  readonly scanExactValue = signal<string>('0');
  readonly scanStartHex = signal<string>('0x00100000');
  readonly scanEndHex = signal<string>('0x02000000');
  readonly activeScanKey = signal<string | null>(null);
  readonly remoteWsUrl = signal<string>('ws://192.168.0.10:8765');

  readonly activeGamePreset = computed(() => {
    const id = this.selectedPresetId() || this.activeProfile().presetId;
    if (!id) {
      return null;
    }
    return this.gamePresets().find((p) => p.id === id) ?? null;
  });

  readonly projectedPosition = computed(() => {
    const tel = this.bridge.telemetry();
    if (!tel) {
      return null;
    }
    const cal = this.activeProfile().calibration;
    return {
      ...projectGameToMap(tel.x, tel.y, cal),
      angle: tel.angle,
      rawX: tel.x,
      rawY: tel.y,
      rawZ: tel.z
    };
  });

  readonly platformLabel = computed(() => {
    switch (this.platform()) {
      case 'desktop-electron':
        return 'Windows (.exe)';
      case 'mobile-android':
        return 'Android (.apk)';
      default:
        return 'Web';
    }
  });

  constructor() {
    effect(() => {
      if (!this.bridge.scanState().scanning) {
        this.activeScanKey.set(null);
      }
    });

    // Atualiza o marcador no WebContentsView sempre que a telemetria ou calibração mudar
    effect(() => {
      const pos = this.projectedPosition();
      const icon = this.getSelectedIconOption();
      const profile = this.activeProfile();
      const alerts = profile.alerts;
      const keepIconVisible = !!profile.keepIconVisible;
      if (pos && window.gameLiveMapDesktop?.updateMapMarker) {
        untracked(() => {
          this.lastPlottedMapPos.set({ mapX: pos.mapX, mapY: pos.mapY });
          if (!this.hasPlottedMarker()) {
            this.hasPlottedMarker.set(true);
          }
        });
        const deltas = computeRadiusMapDeltas(
          alerts?.radiusDistance ?? 120,
          profile.calibration,
          untracked(() => this.mapEngineInfo().mapBounds),
          pos.mapY
        );
        void window.gameLiveMapDesktop.updateMapMarker({
          mapX: pos.mapX,
          mapY: pos.mapY,
          angle: pos.angle,
          iconFileName: icon.fileName,
          anchorBottom: icon.anchorBottom,
          radiusVisible: !!alerts?.enableProximityAlerts,
          radiusDistance: alerts?.radiusDistance ?? 120,
          deltaMapX: deltas.deltaMapX,
          deltaMapY: deltas.deltaMapY,
          keepIconVisible
        });
      }
      if (pos && this.isDesktop && untracked(() => this.mapLoaded()) && alerts?.enableProximityAlerts) {
        void this.checkNearbyMarkerAlerts(pos.mapX, pos.mapY);
      }
    });

    // Escuta o evento de arraste do marcador no mapa (item 2.4 -> atualiza 1.6)
    if (typeof window !== 'undefined' && window.gameLiveMapDesktop?.onMapMarkerDragged) {
      window.gameLiveMapDesktop.onMapMarkerDragged(({ mapX, mapY }) => {
        const tel = this.bridge.telemetry();
        const profile = this.activeProfile();
        const cal = profile.calibration;
        const unadjusted = tel
          ? projectGameToMap(tel.x, tel.y, { ...cal, adjustOffsetX: 0, adjustOffsetY: 0 })
          : { mapX: cal.baseMapX, mapY: cal.baseMapY };
        const newOffsetX = Number((mapX - unadjusted.mapX).toFixed(5));
        const newOffsetY = Number((mapY - unadjusted.mapY).toFixed(5));

        this.pendingPresetCenterFromBounds = false;
        this.lastPlottedMapPos.set({ mapX, mapY });
        this.hasPlottedMarker.set(true);
        this.activeProfile.update((p) => ({
          ...p,
          autoFitWorldBounds: false,
          calibration: {
            ...p.calibration,
            adjustOffsetX: newOffsetX,
            adjustOffsetY: newOffsetY
          }
        }));
        this.notify(`Diferença atualizada pelo arraste: ΔX=${newOffsetX}, ΔY=${newOffsetY}`);
        if (this.isDesktop && this.mapLoaded() && this.activeProfile().alerts?.enableProximityAlerts) {
          void this.checkNearbyMarkerAlerts(mapX, mapY, true);
        }
      });

      window.gameLiveMapDesktop.onMapUrlChanged((url) => {
        this.activeProfile.update((p) => ({ ...p, mapUrl: url }));
      });

      window.gameLiveMapDesktop.onMapEngineInfo?.((info) => {
        this.applyDetectedMapEngineInfo(info);
      });

      window.gameLiveMapDesktop.onMapProximityRecheck?.(() => {
        if (!this.isDesktop || !this.mapLoaded() || !this.activeProfile().alerts?.enableProximityAlerts) {
          return;
        }
        const pos = this.projectedPosition() ?? this.lastPlottedMapPos();
        if (pos) {
          void this.checkNearbyMarkerAlerts(pos.mapX, pos.mapY, true);
        }
      });

      window.gameLiveMapDesktop.onMapProximityBannerDismissed?.(() => {
        this.proximityBannerDismissed = true;
      });

      window.gameLiveMapDesktop.onSaveConverterOpenMap?.((url) => {
        if (!url) {
          return;
        }
        this.activeProfile.update((p) => ({
          ...p,
          title: p.title.includes('San Andreas') ? p.title : 'GTA San Andreas — JeanRopke (GTASAMap)',
          provider: 'JeanRopke',
          mapUrl: url
        }));
        void this.loadMap();
      });
    }

    if (this.isMobileAndroid && typeof window !== 'undefined') {
      this.platformService.onAndroidMapUrlChanged((url) => {
        this.activeProfile.update((p) => ({ ...p, mapUrl: url }));
      });

      this.androidBackListener = () => {
        this.handleAndroidBackNavigation();
      };
      window.addEventListener('glm:android-back', this.androidBackListener);

      this.androidPopStateListener = () => {
        if (this.helpOpen()) {
          this.mobileHistoryStateActive = false;
          this.closeHelp();
          return;
        }
        if (this.drawerOpen()) {
          this.mobileHistoryStateActive = false;
          this.closeMobileDrawer(false);
        }
      };
      window.addEventListener('popstate', this.androidPopStateListener);
    }
  }

  ngOnDestroy(): void {
    this.unmarkingCancelled = true;
    this.stopCarouselTimer();
    if (this.androidBackListener && typeof window !== 'undefined') {
      window.removeEventListener('glm:android-back', this.androidBackListener);
      this.androidBackListener = null;
    }
    if (this.androidPopStateListener && typeof window !== 'undefined') {
      window.removeEventListener('popstate', this.androidPopStateListener);
      this.androidPopStateListener = null;
    }
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
    if (this.radiusCheckTimer) {
      clearTimeout(this.radiusCheckTimer);
      this.radiusCheckTimer = null;
    }
    if (this.pillFadeTimer) {
      clearTimeout(this.pillFadeTimer);
      this.pillFadeTimer = null;
    }
  }

  toggleDrawer(): void {
    const next = !this.drawerOpen();
    if (!next && this.isMobileAndroid) {
      this.closeMobileDrawer();
      return;
    }
    this.drawerOpen.set(next);
    if (!next) {
      this.historyTabOpen.set(false);
    }
    this.syncDrawerWidth();
    if (this.isMobileAndroid && next) {
      this.pushMobileHistoryGuard();
      void this.platformService.setAndroidOverlayState(true);
    }
  }

  closeMobileDrawer(popHistory = true): void {
    if (!this.drawerOpen()) {
      return;
    }
    this.drawerOpen.set(false);
    this.historyTabOpen.set(false);
    this.mobileDrawerDragX.set(0);
    this.mobileDrawerDragging.set(false);
    this.syncDrawerWidth();
    if (this.isMobileAndroid) {
      void this.platformService.setAndroidOverlayState(this.helpOpen());
      if (popHistory && this.mobileHistoryStateActive && typeof history !== 'undefined') {
        this.mobileHistoryStateActive = false;
        history.back();
      } else {
        this.mobileHistoryStateActive = false;
      }
    }
  }

  private pushMobileHistoryGuard(): void {
    if (!this.isMobileAndroid || typeof history === 'undefined' || this.mobileHistoryStateActive) {
      return;
    }
    try {
      history.pushState({ glmMobileOverlay: true }, '');
      this.mobileHistoryStateActive = true;
    } catch {
      this.mobileHistoryStateActive = false;
    }
  }

  private handleAndroidBackNavigation(): void {
    if (this.helpOpen()) {
      this.closeHelp();
      return;
    }
    if (this.drawerOpen()) {
      this.closeMobileDrawer();
      return;
    }
    if (this.mapLoaded()) {
      this.returnToHome();
    }
  }

  onMobileDrawerTouchStart(event: TouchEvent): void {
    if (!this.isMobileAndroid || event.touches.length !== 1) {
      return;
    }
    const target = event.target as HTMLElement | null;
    if (target?.closest('input, select, textarea, button, .radius-slider')) {
      return;
    }
    this.mobileDrawerTouchStartX = event.touches[0].clientX;
    this.mobileDrawerTouchStartY = event.touches[0].clientY;
    this.mobileDrawerSwipeActive = false;
  }

  onMobileDrawerTouchMove(event: TouchEvent): void {
    if (!this.isMobileAndroid || this.mobileDrawerTouchStartX === null || this.mobileDrawerTouchStartY === null) {
      return;
    }
    const touch = event.touches[0];
    const deltaX = touch.clientX - this.mobileDrawerTouchStartX;
    const deltaY = touch.clientY - this.mobileDrawerTouchStartY;

    if (!this.mobileDrawerSwipeActive) {
      if (Math.abs(deltaY) > 16 && Math.abs(deltaY) >= Math.abs(deltaX)) {
        this.mobileDrawerTouchStartX = null;
        this.mobileDrawerTouchStartY = null;
        return;
      }
      if (deltaX > 22 && deltaX > Math.abs(deltaY) * 1.35) {
        this.mobileDrawerSwipeActive = true;
        this.mobileDrawerDragging.set(true);
      } else {
        return;
      }
    }

    if (this.mobileDrawerSwipeActive) {
      this.mobileDrawerDragX.set(Math.max(0, deltaX));
    }
  }

  onMobileDrawerTouchEnd(_event: TouchEvent): void {
    if (!this.isMobileAndroid) {
      return;
    }
    const draggedX = this.mobileDrawerDragX();
    const shouldClose = this.mobileDrawerSwipeActive && draggedX > 95;
    this.mobileDrawerTouchStartX = null;
    this.mobileDrawerTouchStartY = null;
    this.mobileDrawerSwipeActive = false;
    this.mobileDrawerDragging.set(false);
    if (shouldClose) {
      this.closeMobileDrawer();
    } else {
      this.mobileDrawerDragX.set(0);
    }
  }

  onMobileDrawerTouchCancel(): void {
    this.mobileDrawerTouchStartX = null;
    this.mobileDrawerTouchStartY = null;
    this.mobileDrawerSwipeActive = false;
    this.mobileDrawerDragging.set(false);
    this.mobileDrawerDragX.set(0);
  }

  private measureTopBarInsetPx(): number {
    if (typeof document === 'undefined' || typeof window === 'undefined') {
      return 0;
    }
    const topBar = document.querySelector('.top-bar') as HTMLElement | null;
    if (!topBar) {
      return 0;
    }
    const rect = topBar.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    return Math.max(0, Math.round(rect.bottom * dpr));
  }

  setHistoryTabOpen(open: boolean): void {
    this.historyTabOpen.set(open);
    this.syncDrawerWidth();
  }

  onHistoryTabPointerDown(event: PointerEvent): void {
    this.historyDragStartX = event.clientX;
    this.historyDragHandled = false;
  }

  onHistoryTabPointerMove(event: PointerEvent): void {
    if (this.historyDragStartX === null || this.historyDragHandled) {
      return;
    }
    const deltaX = event.clientX - this.historyDragStartX;
    if (deltaX <= -22) {
      this.historyDragHandled = true;
      this.setHistoryTabOpen(true);
    } else if (deltaX >= 22) {
      this.historyDragHandled = true;
      this.setHistoryTabOpen(false);
    }
  }

  onHistoryTabPointerUp(_event: PointerEvent): void {
    this.historyDragStartX = null;
  }

  onHistoryTabClick(): void {
    if (this.historyDragHandled) {
      this.historyDragHandled = false;
      return;
    }
    this.setHistoryTabOpen(!this.historyTabOpen());
  }

  private syncDrawerWidth(): void {
    if (!window.gameLiveMapDesktop?.setDrawerWidth) {
      return;
    }
    const width = this.drawerOpen() ? DRAWER_WIDTH_PX : 0;
    void window.gameLiveMapDesktop.setDrawerWidth(width);
  }

  openHelp(): void {
    this.helpOpen.set(true);
    if (window.gameLiveMapDesktop?.setMapVisible) {
      void window.gameLiveMapDesktop.setMapVisible(false);
    }
    if (this.isMobileAndroid) {
      void this.platformService.setAndroidOverlayState(true);
    }
  }

  openSaveConverter(): void {
    if (window.gameLiveMapDesktop?.openSaveConverterWindow) {
      void window.gameLiveMapDesktop.openSaveConverterWindow();
      return;
    }
    window.open('#/save-converter', '_blank', 'width=780,height=690,noopener,noreferrer');
  }

  closeHelp(): void {
    this.helpOpen.set(false);
    if (window.gameLiveMapDesktop?.setMapVisible) {
      void window.gameLiveMapDesktop.setMapVisible(true);
    }
    if (this.isMobileAndroid) {
      void this.platformService.setAndroidOverlayState(this.drawerOpen());
    }
  }

  async toggleOpenWindows(): Promise<void> {
    const next = !this.openWindowsVisible();
    this.openWindowsVisible.set(next);
    if (next) {
      await this.refreshOpenWindows();
    }
  }

  async refreshOpenWindows(): Promise<void> {
    if (!window.gameLiveMapDesktop?.listOpenWindows) {
      return;
    }
    this.openWindowsLoading.set(true);
    try {
      const list = await window.gameLiveMapDesktop.listOpenWindows();
      this.openWindows.set(list);
    } finally {
      this.openWindowsLoading.set(false);
    }
  }

  async selectOpenWindow(proc: OpenWindowProcess): Promise<void> {
    const currEmu = this.activeProfile().emulator;
    const emulator: EmulatorType =
      proc.detectedEmulator ??
      (!currEmu || currEmu === 'none' ? 'pcsx2' : currEmu);
    const defaultPort = emulator === 'pcsx2' ? 28011 : 55355;

    this.activeProfile.update((p) => ({
      ...p,
      emulator,
      port: p.emulator === emulator && p.port ? p.port : defaultPort,
      executablePath: proc.executablePath || p.executablePath
    }));

    this.openWindowsVisible.set(false);

    if (proc.executablePath && window.gameLiveMapDesktop?.checkEmulatorConfig) {
      const check = await window.gameLiveMapDesktop.checkEmulatorConfig(
        proc.executablePath,
        emulator
      );
      if (check.warning) {
        this.notify(check.warning);
      }
    }

    await this.connectAndValidateEmulator();
  }

  applyPreset(preset: QuickMapPreset, openImmediately = true): void {
    this.calibrationOrigin = 'default';
    this.pendingPresetCenterFromBounds = false;
    this.activeProfile.update((p) => ({
      ...p,
      title: preset.title,
      provider: preset.provider,
      mapUrl: preset.url,
      gameId: preset.defaultGameId || p.gameId
    }));
    if (openImmediately) {
      void this.loadMap();
    }
  }

  async loadMap(opts?: { preserveTestCoords?: boolean }): Promise<void> {
    const url = this.activeProfile().mapUrl.trim();
    if (!url) {
      this.notify('Informe a URL de um mapa antes de carregar.');
      return;
    }
    this.preserveRestoredTestCoords = Boolean(opts?.preserveTestCoords);
    this.mapLoaded.set(true);
    this.hasPlottedMarker.set(false);
    this.lastPlottedMapPos.set(null);
    this.clearProximityCarouselState();
    if (window.gameLiveMapDesktop?.setMapVisible) {
      void window.gameLiveMapDesktop.setMapVisible(true);
    }
    this.notify(`Carregando mapa: ${url}`);
    if (this.isMobileAndroid) {
      if (this.drawerOpen()) {
        this.closeMobileDrawer();
      }
      const topInsetPx = this.measureTopBarInsetPx();
      await this.platformService.openMapUrl(url, topInsetPx);
      return;
    }
    await this.platformService.openMapUrl(url);
  }

  returnToHome(): void {
    this.unmarkingCancelled = true;
    this.mapLoaded.set(false);
    if (window.gameLiveMapDesktop?.setMapVisible) {
      void window.gameLiveMapDesktop.setMapVisible(false);
    }
    if (this.isMobileAndroid) {
      void this.platformService.setAndroidMapVisible(false);
    }
  }

  async toggleBulkUnmark(): Promise<void> {
    if (this.unmarkingActive()) {
      this.unmarkingCancelled = true;
      this.notify('Cancelando desmarcação automática...');
      return;
    }

    const bridge = typeof window !== 'undefined' ? window.gameLiveMapDesktop : undefined;
    if (
      !bridge?.prepareBulkUnmark ||
      !bridge?.getMarkedLocationsSummary ||
      !bridge?.unmarkLocation ||
      !bridge?.finishBulkUnmark
    ) {
      this.notify('Desmarcação automática disponível apenas no aplicativo desktop Windows (.exe).');
      return;
    }

    this.unmarkingCancelled = false;
    this.unmarkingActive.set(true);
    this.unmarkingDone.set(0);
    this.unmarkingTotal.set(0);

    let prep = { provider: 'unknown', toggledHideFound: false };
    let changedCount = 0;
    let failedCount = 0;

    try {
      prep = await bridge.prepareBulkUnmark();
      if (prep.toggledHideFound) {
        await new Promise((r) => setTimeout(r, 350));
      }

      const summary = await bridge.getMarkedLocationsSummary(this.unmarkOnlyVisibleCategories());
      if (summary.provider === 'unknown') {
        this.notify('Abra um mapa do MapGenie ou JeanRopke para desmarcar marcações ativas.');
        return;
      }

      if (!summary.items || summary.items.length === 0) {
        this.notify('Nenhuma marcação ativa/encontrada foi detectada neste mapa.');
        return;
      }

      this.unmarkingTotal.set(summary.items.length);
      this.notify(`Iniciando desmarcação de ${summary.items.length} marcação(ões) (${summary.provider})...`);

      for (let i = 0; i < summary.items.length; i++) {
        if (this.unmarkingCancelled || !this.mapLoaded()) {
          break;
        }
        const item = summary.items[i];
        const markerLabel = (item.title || '').trim() || `Marcador #${item.id}`;
        this.notify(`Desmarcando (${i + 1}/${summary.items.length}): ${markerLabel}`);
        const res = await bridge.unmarkLocation(item);
        if (res.ok && !res.skipped) {
          changedCount++;
        } else if (!res.ok) {
          failedCount++;
        }
        this.unmarkingDone.set(i + 1);

        if (summary.provider === 'mapgenie' && i + 1 < summary.items.length && !this.unmarkingCancelled) {
          await new Promise((r) => setTimeout(r, 220));
        }
      }

      if (this.unmarkingCancelled) {
        this.notify(`Desmarcação cancelada (${changedCount} desmarcadas).`);
      } else if (failedCount > 0) {
        this.notify(
          `Concluído: ${changedCount} desmarcadas, ${failedCount} não puderam ser abertas (verifique categorias visíveis).`
        );
      } else if (changedCount === 0) {
        this.notify('Nenhuma marcação ativa/encontrada foi detectada neste mapa.');
      } else {
        this.notify(`${changedCount} marcação(ões) desmarcada(s) com sucesso.`);
      }
    } catch (err) {
      this.logger.captureException(err, 'MapHub:toggleBulkUnmark');
      this.notify('Erro durante a desmarcação automática.');
    } finally {
      await bridge
        .finishBulkUnmark({
          restoreHideFound: prep.toggledHideFound,
          changedCount
        })
        .catch(() => false);
      this.unmarkingActive.set(false);
      this.unmarkingCancelled = false;
    }
  }

  async centerOnPlayer(): Promise<void> {
    if (this.isDesktop && !this.mapLoaded()) {
      this.notify('Carregue um mapa primeiro para localizar o jogador.');
      return;
    }
    if (!this.bridge.status().connected && !this.hasPlottedMarker()) {
      this.notify(
        'Emulador não vinculado e sem posição no mapa. Vincule um emulador ou clique em "Plotar Ícone no Mapa".'
      );
      return;
    }
    if (window.gameLiveMapDesktop?.centerMapOnPlayer) {
      const ok = await window.gameLiveMapDesktop.centerMapOnPlayer();
      if (!ok) {
        this.notify('Posição do jogador ainda não plotada no mapa.');
      }
    } else {
      this.notify('Centralização no mapa externo disponível no app Windows (.exe).');
    }
  }

  onEmulatorChange(emulator: EmulatorType): void {
    const defaultPort = emulator === 'pcsx2' ? 28011 : emulator === 'retroarch' ? 55355 : 0;
    this.activeProfile.update((p) => ({
      ...p,
      emulator,
      port: defaultPort
    }));
  }

  async pickEmulatorExe(): Promise<void> {
    if (!window.gameLiveMapDesktop?.pickExecutable) {
      return;
    }
    const chosen = await window.gameLiveMapDesktop.pickExecutable();
    if (chosen) {
      this.activeProfile.update((p) => ({ ...p, executablePath: chosen }));
      const check = await window.gameLiveMapDesktop.checkEmulatorConfig(
        chosen,
        this.activeProfile().emulator ?? 'pcsx2'
      );
      if (check.warning) {
        this.notify(check.warning);
      } else {
        this.notify(`Executável selecionado: ${chosen}`);
      }
    }
  }

  async launchEmulatorExe(): Promise<void> {
    const exe = this.activeProfile().executablePath;
    if (!exe || !window.gameLiveMapDesktop?.launchExecutable) {
      this.notify('Selecione o executável (.exe) do emulador primeiro.');
      return;
    }
    const res = await window.gameLiveMapDesktop.launchExecutable(exe);
    if (!res.ok) {
      this.notify(`Erro ao abrir emulador: ${res.error ?? 'desconhecido'}`);
    } else {
      this.notify('Emulador iniciado. Aguardando carregamento do jogo para vincular.');
    }
  }

  async connectAndValidateEmulator(): Promise<void> {
    const p = this.activeProfile();
    const emu: EmulatorType = p.emulator ?? 'pcsx2';
    if (emu === 'none') {
      this.notify('Selecione PCSX2 ou RetroArch.');
      return;
    }
    const host = p.host || '127.0.0.1';
    const port = Number(p.port || (emu === 'pcsx2' ? 28011 : 55355));
    const status = await this.bridge.connectDesktop(emu, host, port);
    this.logger.setSessionContext({
      emulator: emu,
      gameId: status.gameId ?? p.gameId ?? ''
    });
    if (status.warning && !status.connected) {
      this.logger.warn('Emulator', 'Aviso ao conectar emulador', {
        emulator: emu,
        host,
        port,
        warning: status.warning
      });
    }
    if (status.gameId || status.gameHash || status.gameTitle) {
      this.activeProfile.update((curr) => ({
        ...curr,
        gameId: status.gameId ?? curr.gameId,
        gameHash: status.gameHash ?? curr.gameHash,
        title:
          status.gameTitle &&
          (!curr.title || curr.title.includes('Mapa Interativo'))
            ? status.gameTitle
            : curr.title
      }));
    }

    // Match/apply even when the 0x0-style probe failed: connected + identity is enough.
    const canMatchPreset =
      status.connected && (status.memoryValid || Boolean(status.gameHash || status.gameId || status.gameTitle));
    if (canMatchPreset) {
      await this.presetService.refreshPresets();
      const matched = this.presetService.findMatchingPreset({
        gameHash: status.gameHash,
        gameId: status.gameId,
        gameTitle: status.gameTitle
      });
      if (matched) {
        const keepCalibration =
          this.calibrationOrigin === 'history' && this.isHistoryCompatibleWithPreset(p, matched);
        this.applyGamePreset(matched, {
          notifyUser: false,
          keepCalibration
        });
        if (!status.memoryValid) {
          this.notify(
            `Jogo identificado: ${matched.title} (${matched.gameId}${
              status.gameHash ? ' • Hash ' + status.gameHash : ''
            }) — ponteiro aplicado; leitura de memória ainda limitada (probe falhou).`
          );
        } else if (keepCalibration) {
          this.notify(
            `Jogo identificado: ${matched.title} (${matched.gameId}${
              status.gameHash ? ' • Hash ' + status.gameHash : ''
            }) — ponteiro aplicado; escala/calibração do histórico mantidas!`
          );
        } else {
          this.notify(
            `Jogo identificado: ${matched.title} (${matched.gameId}${
              status.gameHash ? ' • Hash ' + status.gameHash : ''
            }) — ponteiro e dimensões aplicados!`
          );
        }
        if (status.memoryValid) {
          await this.bridge.startPolling(this.activeProfile().memoryConfig);
        }
      } else if (status.memoryValid) {
        this.notify(
          `Vínculo validado (${emu.toUpperCase()}${status.gameId ? ' • ' + status.gameId : ''}${
            status.gameHash ? ' • Hash ' + status.gameHash : ''
          }).`
        );
      } else if (status.warning) {
        this.notify(status.warning);
      }
    }
  }

  async toggleMemoryPolling(): Promise<void> {
    if (this.bridge.pollingActive()) {
      await this.bridge.stopPolling();
      this.notify('Leitura de memória pausada.');
    } else {
      await this.bridge.startPolling(this.activeProfile().memoryConfig);
      this.notify('Leitura contínua de memória iniciada.');
    }
  }

  async handleScanButton(
    mode: 'first' | 'next',
    condition: ScanCondition,
    key: string
  ): Promise<void> {
    if (this.bridge.scanState().scanning) {
      if (this.activeScanKey() === key) {
        await this.bridge.cancelScan();
        this.notify('Busca pausada.');
      }
      return;
    }
    this.activeScanKey.set(key);
    await this.runMemoryScan(mode, condition);
  }

  async runMemoryScan(mode: 'first' | 'next', condition: ScanCondition): Promise<void> {
    const parsed = Number(this.scanExactValue());
    await this.bridge.runScan({
      mode,
      condition,
      value: Number.isFinite(parsed) ? parsed : undefined,
      startHex: this.scanStartHex(),
      endHex: this.scanEndHex()
    });
  }

  applyCandidateAsXyz(addressHex: string, autoSequential: boolean): void {
    const baseAddr = parseInt(addressHex, 16);
    if (Number.isNaN(baseAddr)) {
      return;
    }
    this.activeProfile.update((p) => ({
      ...p,
      memoryConfig: {
        ...p.memoryConfig,
        isPointer: false,
        addressHex: `0x${baseAddr.toString(16).toUpperCase().padStart(8, '0')}`,
        offsetX: '0x0',
        offsetY: autoSequential ? '0x4' : p.memoryConfig.offsetY,
        offsetZ: autoSequential ? '0x8' : p.memoryConfig.offsetZ
      }
    }));
    this.notify(
      autoSequential
        ? `Endereços X/Y/Z preenchidos em sequência a partir de ${addressHex}.`
        : `Endereço X definido para ${addressHex}.`
    );
  }

  updateCalibrationField(
    field: 'scaleX' | 'scaleY' | 'adjustOffsetX' | 'adjustOffsetY',
    rawValue: number | string
  ): void {
    const normalizedRaw =
      typeof rawValue === 'string' ? rawValue.trim().replace(',', '.') : rawValue;
    if (normalizedRaw === '' || normalizedRaw === null || normalizedRaw === undefined) {
      return;
    }
    const val = Number(normalizedRaw);
    if (!Number.isFinite(val)) {
      return;
    }
    this.pendingPresetCenterFromBounds = false;
    const isScaleChange = field === 'scaleX' || field === 'scaleY';
    this.activeProfile.update((p) => ({
      ...p,
      autoFitWorldBounds: false,
      calibration: {
        ...p.calibration,
        [field]: val
      }
    }));
    if (isScaleChange && this.activeProfile().alerts?.enableProximityAlerts) {
      this.syncProximityRadiusOverlay(this.activeProximityMarker()?.color ?? null);
    }
  }

  stepCalibrationScale(field: 'scaleX' | 'scaleY', direction: 1 | -1): void {
    const current = this.activeProfile().calibration[field];
    const nextVal = stepScaleValue(current, direction);
    this.updateCalibrationField(field, nextVal);
  }

  onScaleInputKeydown(field: 'scaleX' | 'scaleY', event: KeyboardEvent): void {
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      this.stepCalibrationScale(field, 1);
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      this.stepCalibrationScale(field, -1);
    }
  }

  multiplyCalibrationScale(factor: number): void {
    if (!Number.isFinite(factor) || factor === 0) {
      return;
    }
    this.pendingPresetCenterFromBounds = false;
    const tel = this.bridge.telemetry();
    const pos = this.projectedPosition();
    this.activeProfile.update((p) => {
      const cal = p.calibration;
      const nextBase: Partial<CalibrationConfig> =
        tel && pos
          ? {
              baseGameX: Number(tel.x.toFixed(4)),
              baseGameY: Number(tel.y.toFixed(4)),
              baseMapX: Number(pos.mapX.toFixed(6)),
              baseMapY: Number(pos.mapY.toFixed(6)),
              adjustOffsetX: 0,
              adjustOffsetY: 0
            }
          : {};
      return {
        ...p,
        autoFitWorldBounds: false,
        calibration: {
          ...cal,
          ...nextBase,
          scaleX: Number((cal.scaleX * factor).toFixed(10)),
          scaleY: Number((cal.scaleY * factor).toFixed(10))
        }
      };
    });
    const updated = this.activeProfile().calibration;
    if (this.activeProfile().alerts?.enableProximityAlerts) {
      this.syncProximityRadiusOverlay(this.activeProximityMarker()?.color ?? null);
    }
    const factorLabel =
      Math.abs(factor - 1 / 3) < 1e-6
        ? '÷3'
        : Math.abs(factor - 0.5) < 1e-6
          ? '÷2'
          : `×${Number(factor.toFixed(4))}`;
    this.notify(`Escala ajustada (${factorLabel}): X=${updated.scaleX}, Y=${updated.scaleY}`);
  }

  captureMemoryPointAsBase(): void {
    const tel = this.bridge.telemetry();
    const pos = this.projectedPosition();
    if (!tel || !pos) {
      this.notify('Inicie a leitura de memória ao vivo antes de ancorar o ponto base.');
      return;
    }
    this.activeProfile.update((p) => ({
      ...p,
      autoFitWorldBounds: false,
      calibration: {
        ...p.calibration,
        baseGameX: Number(tel.x.toFixed(4)),
        baseGameY: Number(tel.y.toFixed(4)),
        baseMapX: Number(pos.mapX.toFixed(6)),
        baseMapY: Number(pos.mapY.toFixed(6)),
        adjustOffsetX: 0,
        adjustOffsetY: 0
      }
    }));
    this.notify(
      `1º Ponto Base ancorado em (${tel.x.toFixed(1)}, ${tel.y.toFixed(1)}). Agora altere a Escala (ou ande até outro local, arraste o pino e clique em "Calibrar 2º Ponto").`
    );
  }

  calibrateScaleFromSecondPoint(): void {
    const tel = this.bridge.telemetry();
    const pos = this.projectedPosition();
    if (!tel || !pos) {
      this.notify('Inicie a leitura de memória ao vivo para calibrar pelo 2º ponto.');
      return;
    }
    const cal = this.activeProfile().calibration;
    const dist = Math.hypot(tel.x - cal.baseGameX, tel.y - cal.baseGameY);
    if (dist < 5) {
      this.notify(
        'Ande pelo menos alguns metros a partir do 1º Ponto Base, arraste o pino até sua posição real no mapa e clique novamente.'
      );
      return;
    }

    const solved = computeScaleFromTwoPoints(
      { x: cal.baseGameX, y: cal.baseGameY },
      { mapX: cal.baseMapX, mapY: cal.baseMapY },
      { x: tel.x, y: tel.y },
      { mapX: pos.mapX, mapY: pos.mapY },
      cal.projectionMode,
      { scaleX: cal.scaleX, scaleY: cal.scaleY }
    );

    this.activeProfile.update((p) => ({
      ...p,
      autoFitWorldBounds: false,
      calibration: {
        ...p.calibration,
        scaleX: solved.scaleX,
        scaleY: solved.scaleY,
        adjustOffsetX: 0,
        adjustOffsetY: 0
      }
    }));
    if (this.activeProfile().alerts?.enableProximityAlerts) {
      this.syncProximityRadiusOverlay(this.activeProximityMarker()?.color ?? null);
    }
    this.notify(`Escala calibrada pelos 2 pontos: Escala X=${solved.scaleX}, Escala Y=${solved.scaleY}`);
  }

  updateProfileTextField(
    field: 'title' | 'mapUrl' | 'host' | 'gameId' | 'gameHash',
    value: string
  ): void {
    this.activeProfile.update((p) => ({
      ...p,
      [field]: value ?? ''
    }));
  }

  updateEmulatorPort(rawPort: number | string): void {
    const parsed = Number(rawPort);
    if (!Number.isFinite(parsed)) {
      return;
    }
    this.activeProfile.update((p) => ({
      ...p,
      port: Math.max(0, Math.round(parsed))
    }));
  }

  updateMemoryConfigField<K extends keyof MemoryConfig>(field: K, value: MemoryConfig[K]): void {
    this.activeProfile.update((p) => ({
      ...p,
      memoryConfig: {
        ...p.memoryConfig,
        [field]: value
      }
    }));
  }

  updateMemoryPollInterval(rawValue: number | string): void {
    const parsed = Number(rawValue);
    if (!Number.isFinite(parsed)) {
      return;
    }
    this.activeProfile.update((p) => ({
      ...p,
      memoryConfig: {
        ...p.memoryConfig,
        pollIntervalMs: Math.max(40, Math.round(parsed))
      }
    }));
  }

  updateKeepIconVisible(enabled: boolean): void {
    const flag = !!enabled;
    this.activeProfile.update((p) => ({
      ...p,
      keepIconVisible: flag
    }));
    if (this.isDesktop && window.gameLiveMapDesktop?.setMapKeepIconVisible) {
      void window.gameLiveMapDesktop.setMapKeepIconVisible(flag);
    }
    // Se não houver telemetria contínua ativa mas já houver marcador plotado, atualiza também via updateMapMarker
    if (flag && this.isDesktop && this.mapLoaded() && !this.projectedPosition()) {
      const fallbackPos = this.lastPlottedMapPos();
      if (fallbackPos && window.gameLiveMapDesktop?.updateMapMarker) {
        const icon = this.getSelectedIconOption();
        const alerts = this.activeProfile().alerts;
        const radiusCfg = this.getCurrentRadiusDeltas(fallbackPos.mapY);
        void window.gameLiveMapDesktop.updateMapMarker({
          mapX: fallbackPos.mapX,
          mapY: fallbackPos.mapY,
          iconFileName: icon.fileName,
          anchorBottom: icon.anchorBottom,
          radiusVisible: !!alerts?.enableProximityAlerts,
          radiusDistance: radiusCfg.radiusDistance,
          deltaMapX: radiusCfg.deltaMapX,
          deltaMapY: radiusCfg.deltaMapY,
          keepIconVisible: true
        });
      }
    }
  }

  private isHistoryCompatibleWithPreset(
    profile: GameProfile,
    preset: GamePresetManifest
  ): boolean {
    const normCode = (v?: string) => (v || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
    const hasIdentity = Boolean(
      (profile.presetId && profile.presetId.trim()) ||
        (profile.gameId && profile.gameId.trim()) ||
        (profile.gameHash && profile.gameHash.trim())
    );
    if (!hasIdentity) {
      return false;
    }
    if (profile.presetId && profile.presetId === preset.id) {
      return true;
    }
    if (profile.presetId && profile.presetId !== preset.id) {
      return false;
    }
    const pCode = normCode(profile.gameId);
    const mCode = normCode(preset.gameId);
    if (pCode && mCode) {
      return pCode === mCode;
    }
    const pHash = (profile.gameHash || '').trim().toLowerCase();
    if (pHash) {
      const presetHashes = [
        preset.hashes.pcsx2Uuid,
        preset.hashes.crc32,
        preset.hashes.elfMd5,
        preset.hashes.elfSha1,
        preset.hashes.raMd5
      ]
        .filter((h): h is string => Boolean(h))
        .map((h) => h.trim().toLowerCase());
      if (presetHashes.length > 0) {
        return presetHashes.includes(pHash);
      }
    }
    return false;
  }

  private buildHistorySnapshot(): GameProfile {
    const curr = structuredClone(this.activeProfile());
    const resolvedPresetId = this.selectedPresetId() || curr.presetId;
    return {
      ...curr,
      presetId: resolvedPresetId || undefined,
      autoFitWorldBounds: false,
      keepIconVisible: Boolean(curr.keepIconVisible),
      scannerConfig: {
        startHex: this.scanStartHex(),
        endHex: this.scanEndHex(),
        exactValue: this.scanExactValue()
      },
      testCoords: {
        mapX: String(this.testCoordX() ?? '0'),
        mapY: String(this.testCoordY() ?? '0')
      }
    };
  }

  saveCurrentToHistory(asNew = false): void {
    const currentSession = this.activeProfile();
    const snapshot = this.buildHistorySnapshot();
    const saved = asNew
      ? this.historyService.saveAsNew(snapshot)
      : this.historyService.saveProfile(snapshot);

    this.calibrationOrigin = 'history';
    this.pendingPresetCenterFromBounds = false;
    this.activeProfile.set({
      ...structuredClone(saved),
      autoFitWorldBounds: false,
      emulator: currentSession.emulator ?? 'pcsx2',
      host: currentSession.host ?? '127.0.0.1',
      port: currentSession.port ?? 28011,
      executablePath: currentSession.executablePath ?? ''
    });
    this.notify(`Perfil salvo no histórico: "${saved.title}"`);
  }

  loadFromHistory(item: GameProfile): void {
    const currentSession = this.activeProfile();
    const normalized = this.historyService.normalizeProfile(structuredClone(item));
    const emulatorConnected = this.bridge.status().connected;

    this.calibrationOrigin = 'history';
    this.pendingPresetCenterFromBounds = false;

    const nextProfile: GameProfile = {
      ...normalized,
      autoFitWorldBounds: false,
      emulator: currentSession.emulator ?? 'pcsx2',
      host: currentSession.host ?? '127.0.0.1',
      port: currentSession.port ?? 28011,
      executablePath: currentSession.executablePath ?? '',
      gameId:
        emulatorConnected && currentSession.gameId && !normalized.gameId
          ? currentSession.gameId
          : (normalized.gameId ?? currentSession.gameId ?? ''),
      gameHash:
        emulatorConnected && currentSession.gameHash && !normalized.gameHash
          ? currentSession.gameHash
          : (normalized.gameHash ?? currentSession.gameHash)
    };

    this.activeProfile.set(nextProfile);
    this.selectedPresetId.set(nextProfile.presetId ?? '');

    if (nextProfile.scannerConfig) {
      this.scanStartHex.set(nextProfile.scannerConfig.startHex);
      this.scanEndHex.set(nextProfile.scannerConfig.endHex);
      this.scanExactValue.set(nextProfile.scannerConfig.exactValue);
    }

    let preserveTestCoords = false;
    if (nextProfile.testCoords) {
      this.testCoordX.set(nextProfile.testCoords.mapX);
      this.testCoordY.set(nextProfile.testCoords.mapY);
      preserveTestCoords =
        nextProfile.testCoords.mapX !== '0' || nextProfile.testCoords.mapY !== '0';
    }

    if (this.bridge.pollingActive()) {
      void this.bridge.startPolling(nextProfile.memoryConfig);
    }

    void this.loadMap({ preserveTestCoords });
    this.notify(`Perfil restaurado: "${nextProfile.title}"`);
  }

  deleteFromHistory(id: string): void {
    this.historyService.deleteProfile(id);
  }

  exportHistoryJson(): void {
    const json = this.historyService.exportJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'gamelivemap-historico.json';
    a.click();
    URL.revokeObjectURL(url);
  }

  onImportJsonFile(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) {
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const count = this.historyService.importJson(String(reader.result ?? '[]'));
        this.notify(`${count} perfil(is) importado(s) para o histórico.`);
      } catch (err) {
        this.logger.warn('HistoryImport', 'Falha ao importar arquivo JSON de historico', {
          fileName: file.name,
          error: err instanceof Error ? err.message : String(err)
        });
        this.notify(err instanceof Error ? err.message : 'Falha ao importar JSON.');
      }
    };
    reader.readAsText(file);
  }

  private getSelectedIconOption(): PlayerIconOption {
    const id = this.activeProfile().playerIconId || 'arrow-cyan';
    return this.playerIcons.find((i) => i.id === id) ?? this.playerIcons[0];
  }

  async selectPlayerIcon(icon: PlayerIconOption): Promise<void> {
    this.activeProfile.update((p) => ({ ...p, playerIconId: icon.id }));
    if (window.gameLiveMapDesktop?.setMapIcon) {
      await window.gameLiveMapDesktop.setMapIcon({
        iconFileName: icon.fileName,
        anchorBottom: icon.anchorBottom
      });
    }
    this.notify(`Ícone selecionado: ${icon.label}`);
  }

  async openMapDevTools(): Promise<void> {
    if (!this.mapLoaded() || !window.gameLiveMapDesktop?.openMapDevTools) {
      this.notify('Carregue um mapa primeiro para abrir o DevTools do frame.');
      return;
    }
    await window.gameLiveMapDesktop.openMapDevTools();
  }

  private applyDetectedMapEngineInfo(info: MapEngineInfo): void {
    this.mapEngineInfo.set(info);
    this.logger.setSessionContext({
      mapEngine: info.engine,
      gameId: this.activeProfile().gameId ?? '',
      presetId: this.selectedPresetId() || this.activeProfile().presetId || ''
    });
    if (info.center && !this.preserveRestoredTestCoords) {
      this.testCoordX.set(info.center.mapX.toFixed(2));
      this.testCoordY.set(info.center.mapY.toFixed(2));
    }
    if (!info.detected) {
      return;
    }
    if (info.mapBounds && !isPlaceholderGlobalMercatorBounds(info.mapBounds)) {
      this.tryAutoFitCalibration(info.mapBounds, false);
    }
    this.syncRestoredProfileStateToMap();
  }

  private syncRestoredProfileStateToMap(): void {
    if (!this.isDesktop || !window.gameLiveMapDesktop) {
      return;
    }
    const profile = this.activeProfile();
    const icon = this.getSelectedIconOption();
    void window.gameLiveMapDesktop.setMapIcon({
      iconFileName: icon.fileName,
      anchorBottom: icon.anchorBottom
    });
    if (window.gameLiveMapDesktop.setMapKeepIconVisible) {
      void window.gameLiveMapDesktop.setMapKeepIconVisible(!!profile.keepIconVisible);
    }
    const pos = this.projectedPosition();
    if (pos) {
      const radiusCfg = this.getCurrentRadiusDeltas(pos.mapY);
      this.lastPlottedMapPos.set({ mapX: pos.mapX, mapY: pos.mapY });
      this.hasPlottedMarker.set(true);
      void window.gameLiveMapDesktop.updateMapMarker({
        mapX: pos.mapX,
        mapY: pos.mapY,
        angle: pos.angle,
        iconFileName: icon.fileName,
        anchorBottom: icon.anchorBottom,
        radiusVisible: !!profile.alerts?.enableProximityAlerts,
        radiusDistance: radiusCfg.radiusDistance,
        deltaMapX: radiusCfg.deltaMapX,
        deltaMapY: radiusCfg.deltaMapY,
        keepIconVisible: !!profile.keepIconVisible
      });
      if (profile.alerts?.enableProximityAlerts) {
        void this.checkNearbyMarkerAlerts(pos.mapX, pos.mapY, true);
      }
    } else {
      this.syncProximityRadiusOverlay(null);
    }
  }

  async refreshMapEngine(): Promise<void> {
    if (!window.gameLiveMapDesktop?.getMapEngineInfo) {
      return;
    }
    const info = await window.gameLiveMapDesktop.getMapEngineInfo();
    this.applyDetectedMapEngineInfo(info);
    this.notify(
      info.detected
        ? `API do mapa detectada: ${info.engine.toUpperCase()}.`
        : `API do mapa não detectada (${info.diagnostic ?? 'sem detalhes'}).`
    );
  }

  onSelectGamePresetId(presetId: string): void {
    this.selectedPresetId.set(presetId);
    const found = this.gamePresets().find((p) => p.id === presetId);
    if (found) {
      this.applyGamePreset(found, { notifyUser: true });
    }
  }

  applyGamePreset(
    preset: GamePresetManifest,
    opts?: { notifyUser?: boolean; openRecommendedUrl?: string; keepCalibration?: boolean }
  ): void {
    if (!opts?.keepCalibration) {
      this.calibrationOrigin = 'preset';
    }
    this.selectedPresetId.set(preset.id);
    const curr = this.activeProfile();
    const normalizeUrl = (u?: string) => (u || '').trim().replace(/\/+$/, '').toLowerCase();
    const currNorm = normalizeUrl(curr.mapUrl);
    const allowedPresetUrls = new Set<string>(
      [preset.defaultMapUrl, ...(preset.recommendedMaps ?? []).map((m) => m.url)]
        .filter((u): u is string => Boolean(u))
        .map(normalizeUrl)
    );
    const isGenericUrl =
      !currNorm ||
      currNorm === 'https://jeanropke.github.io' ||
      currNorm === 'https://mapgenie.io';
    const switchedDifferentGame =
      Boolean(preset.defaultMapUrl) &&
      allowedPresetUrls.size > 0 &&
      !allowedPresetUrls.has(currNorm) &&
      ((Boolean(curr.presetId) && curr.presetId !== preset.id) ||
        (Boolean(curr.gameId) &&
          Boolean(preset.gameId) &&
          (curr.gameId ?? '').toLowerCase() !== preset.gameId.toLowerCase()) ||
        currNorm.includes('mapgenie.io/') ||
        currNorm.includes('jeanropke.github.io/'));
    const nextUrl =
      opts?.openRecommendedUrl ||
      ((isGenericUrl || switchedDifferentGame) && preset.defaultMapUrl ? preset.defaultMapUrl : curr.mapUrl);
    const urlChanged = normalizeUrl(nextUrl) !== currNorm;
    const providerKey = normalizeProviderKey(nextUrl || curr.provider);
    const matchedRec = (preset.recommendedMaps ?? []).find(
      (m) => normalizeUrl(m.url) === normalizeUrl(nextUrl)
    );
    const savedCal = preset.mapCalibrations?.[providerKey] ?? matchedRec?.calibration;

    const world: WorldDimensions = {
      minX: preset.worldDimensions.minX,
      maxX: preset.worldDimensions.maxX,
      minY: preset.worldDimensions.minY,
      maxY: preset.worldDimensions.maxY,
      width: preset.worldDimensions.maxX - preset.worldDimensions.minX,
      height: preset.worldDimensions.maxY - preset.worldDimensions.minY,
      ...(preset.worldDimensions.ySouthPositive === true ? { ySouthPositive: true } : {})
    };

    let nextCalibration = opts?.keepCalibration
      ? structuredClone(curr.calibration)
      : savedCal
        ? structuredClone(savedCal)
        : curr.calibration;
    const autoFit = opts?.keepCalibration ? false : !savedCal;
    const liveBounds = !urlChanged ? this.mapEngineInfo().mapBounds : undefined;
    const isUnanchoredPresetScale = Boolean(
      !opts?.keepCalibration &&
        savedCal &&
        !savedCal.mapBounds &&
        savedCal.baseMapX === 0 &&
        savedCal.baseMapY === 0 &&
        savedCal.adjustOffsetX === 0 &&
        savedCal.adjustOffsetY === 0
    );

    if (!opts?.keepCalibration) {
      if (autoFit) {
        this.pendingPresetCenterFromBounds = false;
        if (liveBounds) {
          const fitted = computeCalibrationFromBounds(world, liveBounds);
          if (fitted) {
            nextCalibration = fitted;
          }
        }
      } else if (isUnanchoredPresetScale) {
        if (liveBounds && !isPlaceholderGlobalMercatorBounds(liveBounds)) {
          const fitted = computeCalibrationFromBounds(world, liveBounds);
          if (fitted) {
            nextCalibration = {
              ...fitted,
              scaleX: nextCalibration.scaleX,
              scaleY: nextCalibration.scaleY,
              projectionMode: nextCalibration.projectionMode ?? fitted.projectionMode
            };
          }
          this.pendingPresetCenterFromBounds = false;
        } else {
          this.pendingPresetCenterFromBounds = true;
        }
      } else {
        this.pendingPresetCenterFromBounds = false;
      }
    }

    const nextMemory = structuredClone(preset.memoryConfig);
    const nextEmulator: EmulatorType =
      preset.emulator === 'pcsx2' || preset.emulator === 'retroarch'
        ? preset.emulator
        : (curr.emulator ?? 'pcsx2');
    const nextPort = nextEmulator === 'retroarch' ? 55355 : nextEmulator === 'pcsx2' ? 28011 : (curr.port ?? 0);
    this.activeProfile.update((p) => ({
      ...p,
      title: preset.title,
      gameId: preset.gameId || p.gameId,
      gameHash: preset.hashes.pcsx2Uuid || preset.hashes.crc32 || p.gameHash,
      presetId: preset.id,
      emulator: nextEmulator,
      port: nextEmulator !== p.emulator ? nextPort : p.port,
      mapUrl: nextUrl,
      provider: providerKey === 'mapgenie' ? 'MapGenie' : providerKey === 'jeanropke' ? 'JeanRopke' : p.provider,
      memoryConfig: nextMemory,
      worldDimensions: world,
      autoFitWorldBounds: autoFit,
      calibration: nextCalibration
    }));

    if (this.bridge.pollingActive()) {
      void this.bridge.startPolling(nextMemory);
    }

    if (opts?.openRecommendedUrl || (urlChanged && this.mapLoaded())) {
      void this.loadMap();
    }

    if (opts?.notifyUser !== false) {
      this.notify(`Preset aplicado: ${preset.title} (${preset.gameId}).`);
    }
  }

  openPresetRecommendedMap(rec: ProviderMapPreset): void {
    const preset = this.activeGamePreset();
    if (preset) {
      this.applyGamePreset(preset, { notifyUser: false, openRecommendedUrl: rec.url });
    } else {
      this.activeProfile.update((p) => ({
        ...p,
        provider: rec.provider,
        mapUrl: rec.url,
        autoFitWorldBounds: rec.autoFitToMapBounds ?? true
      }));
      void this.loadMap();
    }
  }

  ensureWorldDimensions(): void {
    if (this.activeProfile().worldDimensions) {
      return;
    }
    this.activeProfile.update((p) => ({
      ...p,
      worldDimensions: { minX: -2000, maxX: 2000, minY: -2000, maxY: 2000, width: 4000, height: 4000 },
      autoFitWorldBounds: true
    }));
  }

  updateWorldBound(field: 'minX' | 'maxX' | 'minY' | 'maxY', rawValue: number): void {
    const val = Number(rawValue);
    if (!Number.isFinite(val)) {
      return;
    }
    this.activeProfile.update((p) => {
      const base = p.worldDimensions ?? { minX: -2000, maxX: 2000, minY: -2000, maxY: 2000, width: 4000, height: 4000 };
      const next = { ...base, [field]: val };
      next.width = next.maxX - next.minX;
      next.height = next.maxY - next.minY;
      return { ...p, worldDimensions: next };
    });
  }

  async autoCalibrateFromWorldBounds(): Promise<void> {
    this.ensureWorldDimensions();
    let bounds = this.mapEngineInfo().mapBounds;
    if (!bounds && window.gameLiveMapDesktop?.getMapEngineInfo) {
      const info = await window.gameLiveMapDesktop.getMapEngineInfo();
      this.mapEngineInfo.set(info);
      bounds = info.mapBounds;
    }
    if (!bounds) {
      this.notify('Abra um mapa (MapGenie / JeanRopke) e aguarde detectar a API para auto-calibrar pelas dimensões.');
      return;
    }
    this.tryAutoFitCalibration(bounds, true);
  }

  private tryAutoFitCalibration(bounds: MapGeoBounds, forceResetAdjust: boolean): void {
    const p = this.activeProfile();
    if (!p.worldDimensions) {
      return;
    }
    if (forceResetAdjust) {
      this.calibrationOrigin = 'default';
      this.pendingPresetCenterFromBounds = false;
    } else if (this.calibrationOrigin === 'history') {
      return;
    }

    if (!forceResetAdjust && this.pendingPresetCenterFromBounds) {
      const fittedCenter = computeCalibrationFromBounds(p.worldDimensions, bounds);
      if (fittedCenter) {
        this.pendingPresetCenterFromBounds = false;
        this.activeProfile.update((curr) => ({
          ...curr,
          autoFitWorldBounds: false,
          calibration: {
            ...fittedCenter,
            scaleX: curr.calibration.scaleX,
            scaleY: curr.calibration.scaleY,
            adjustOffsetX: curr.calibration.adjustOffsetX,
            adjustOffsetY: curr.calibration.adjustOffsetY,
            projectionMode: curr.calibration.projectionMode ?? fittedCenter.projectionMode
          }
        }));
        if (this.activeProfile().alerts?.enableProximityAlerts) {
          this.syncProximityRadiusOverlay(this.activeProximityMarker()?.color ?? null);
        }
      }
      return;
    }

    if (!p.autoFitWorldBounds && !forceResetAdjust) {
      return;
    }
    const cal = computeCalibrationFromBounds(
      p.worldDimensions,
      bounds,
      forceResetAdjust
        ? { adjustOffsetX: 0, adjustOffsetY: 0 }
        : { adjustOffsetX: p.calibration.adjustOffsetX, adjustOffsetY: p.calibration.adjustOffsetY }
    );
    if (!cal) {
      return;
    }
    this.activeProfile.update((curr) => ({
      ...curr,
      autoFitWorldBounds: true,
      calibration: cal
    }));
    if (this.activeProfile().alerts?.enableProximityAlerts) {
      this.syncProximityRadiusOverlay(this.activeProximityMarker()?.color ?? null);
    }
    if (forceResetAdjust) {
      this.notify(
        `Mapa configurado pelas dimensões (${p.worldDimensions.width}x${p.worldDimensions.height} → ${
          cal.projectionMode === 'mercator' ? 'WebMercator' : 'Linear'
        }).`
      );
    }
  }

  async refreshPresetsList(): Promise<void> {
    const list = await this.presetService.refreshPresets();
    this.notify(`${list.length} preset(s) JSON carregado(s) da biblioteca.`);
  }

  async saveCurrentAsGamePreset(): Promise<void> {
    const manifest = this.presetService.buildManifestFromProfile(
      this.activeProfile(),
      this.activeGamePreset()
    );
    const res = await this.presetService.savePresetToFolder(manifest);
    if (res.ok) {
      this.selectedPresetId.set(manifest.id);
      this.notify(`Preset salvo na pasta padrão: ${res.fileName}`);
    } else {
      this.notify(res.error || 'Erro ao salvar preset JSON.');
    }
  }

  exportCurrentGamePresetJson(): void {
    const manifest = this.presetService.buildManifestFromProfile(
      this.activeProfile(),
      this.activeGamePreset()
    );
    const json = JSON.stringify(manifest, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safeName = (manifest.gameId || manifest.id || 'game-preset').replace(/[^a-zA-Z0-9._-]/g, '_');
    a.href = url;
    a.download = `${safeName}.json`;
    a.click();
    URL.revokeObjectURL(url);
    this.notify(`Arquivo "${safeName}.json" exportado para compartilhamento!`);
  }

  onImportPresetFile(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) {
      return;
    }
    void this.importJsonBlob(file);
    input.value = '';
  }

  async openPresetsFolder(): Promise<void> {
    const folder = await this.presetService.openPresetsFolder();
    if (folder) {
      this.notify(`Pasta de presets aberta: ${folder}`);
    } else {
      this.notify('Pasta local disponível apenas na versão Windows (.exe).');
    }
  }

  onWindowDragOver(event: DragEvent): void {
    if (!event.dataTransfer?.types?.includes('Files')) {
      return;
    }
    event.preventDefault();
    if (!this.isDraggingJson()) {
      this.isDraggingJson.set(true);
      if (this.isDesktop && this.mapLoaded() && window.gameLiveMapDesktop?.setMapVisible) {
        void window.gameLiveMapDesktop.setMapVisible(false);
      }
    }
  }

  onWindowDragLeave(event: DragEvent): void {
    if (event.relatedTarget !== null) {
      return;
    }
    this.restoreAfterDragOverlay();
  }

  onWindowDrop(event: DragEvent): void {
    event.preventDefault();
    this.restoreAfterDragOverlay();
    const files = event.dataTransfer?.files;
    if (!files || files.length === 0) {
      return;
    }
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      if (f.name.toLowerCase().endsWith('.json')) {
        void this.importJsonBlob(f);
      }
    }
  }

  private restoreAfterDragOverlay(): void {
    if (!this.isDraggingJson()) {
      return;
    }
    this.isDraggingJson.set(false);
    if (this.isDesktop && this.mapLoaded() && !this.helpOpen() && window.gameLiveMapDesktop?.setMapVisible) {
      void window.gameLiveMapDesktop.setMapVisible(true);
    }
  }

  private async importJsonBlob(file: File): Promise<void> {
    try {
      const raw = await file.text();
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const count = this.historyService.importJson(raw);
        this.notify(`${count} perfil(is) importado(s) para o histórico.`);
        return;
      }
      const imported = await this.presetService.importPresetJson(raw);
      this.applyGamePreset(imported, { notifyUser: false });
      const hashLabel = imported.hashes.pcsx2Uuid || imported.hashes.crc32 || imported.hashes.raMd5 || '';
      this.notify(
        `Preset "${imported.title}" (${imported.gameId}${hashLabel ? ' • Hash ' + hashLabel : ''}) importado e aplicado!`
      );
    } catch (err) {
      this.logger.warn('PresetImport', 'Falha ao importar arquivo JSON por upload/drop', {
        fileName: file.name,
        error: err instanceof Error ? err.message : String(err)
      });
      this.notify(err instanceof Error ? err.message : 'Falha ao importar arquivo JSON.');
    }
  }

  async plotDirectCoordinate(): Promise<void> {
    if (this.isDesktop && !this.mapLoaded()) {
      this.notify('Carregue um mapa primeiro antes de plotar o ícone.');
      return;
    }
    const x = Number(this.testCoordX());
    const y = Number(this.testCoordY());
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      this.notify('Informe coordenadas numéricas válidas para plotar.');
      return;
    }
    const icon = this.getSelectedIconOption();
    const alerts = this.activeProfile().alerts;
    if (!window.gameLiveMapDesktop?.updateMapMarker) {
      return;
    }
    const radiusCfg = this.getCurrentRadiusDeltas(y);
    const ok = await window.gameLiveMapDesktop.updateMapMarker({
      mapX: x,
      mapY: y,
      iconFileName: icon.fileName,
      anchorBottom: icon.anchorBottom,
      radiusVisible: !!alerts?.enableProximityAlerts,
      radiusDistance: radiusCfg.radiusDistance,
      deltaMapX: radiusCfg.deltaMapX,
      deltaMapY: radiusCfg.deltaMapY,
      keepIconVisible: !!this.activeProfile().keepIconVisible
    });
    if (!ok) {
      await this.refreshMapEngine();
    } else {
      this.hasPlottedMarker.set(true);
      this.lastPlottedMapPos.set({ mapX: x, mapY: y });
      this.syncProximityRadiusOverlay(undefined, y);
      this.notify(`Ponto plotado na API do mapa em (${x}, ${y}).`);
      if (alerts?.enableProximityAlerts) {
        void this.checkNearbyMarkerAlerts(x, y, true);
      }
    }
  }

  async plotTestMarkerOnMap(): Promise<void> {
    if (this.isDesktop && !this.mapLoaded()) {
      this.notify('Carregue um mapa primeiro antes de plotar o ícone.');
      return;
    }
    const icon = this.getSelectedIconOption();
    const alerts = this.activeProfile().alerts;
    if (!window.gameLiveMapDesktop?.plotTestMarker) {
      this.notify('Plotagem direta no mapa externo disponível no app Windows (.exe).');
      return;
    }
    const radiusCfg = this.getCurrentRadiusDeltas(this.mapEngineInfo().center?.mapY);
    const ok = await window.gameLiveMapDesktop.plotTestMarker({
      iconFileName: icon.fileName,
      anchorBottom: icon.anchorBottom,
      radiusVisible: !!alerts?.enableProximityAlerts,
      radiusDistance: radiusCfg.radiusDistance,
      deltaMapX: radiusCfg.deltaMapX,
      deltaMapY: radiusCfg.deltaMapY,
      keepIconVisible: !!this.activeProfile().keepIconVisible
    });
    if (!ok) {
      await this.refreshMapEngine();
      if (!this.mapEngineInfo().detected) {
        this.notify(
          `API do mapa não detectada (${this.mapEngineInfo().diagnostic ?? 'sem detalhes'}).`
        );
      }
    } else {
      this.hasPlottedMarker.set(true);
      await this.refreshMapEngine();
      const center = this.mapEngineInfo().center;
      if (center) {
        this.lastPlottedMapPos.set({ mapX: center.mapX, mapY: center.mapY });
      }
      this.syncProximityRadiusOverlay(undefined, center?.mapY);
      this.notify('Ícone plotado pela API do mapa! Arraste-o para ajustar.');
      if (center && alerts?.enableProximityAlerts) {
        void this.checkNearbyMarkerAlerts(center.mapX, center.mapY, true);
      }
    }
  }

  updateAlertEnabled(enabled: boolean): void {
    const flag = !!enabled;
    this.activeProfile.update((p) => ({
      ...p,
      alerts: {
        ...p.alerts,
        enableProximityAlerts: flag
      }
    }));
    if (!flag) {
      if (this.radiusCheckTimer) {
        clearTimeout(this.radiusCheckTimer);
        this.radiusCheckTimer = null;
      }
      this.clearProximityCarouselState();
      this.syncProximityRadiusOverlay(null);
      return;
    }
    this.proximityBannerDismissed = false;
    this.webProximityDismissed.set(false);
    this.syncProximityRadiusOverlay(null);
    const pos = this.projectedPosition() ?? this.lastPlottedMapPos();
    if (pos && this.isDesktop && this.mapLoaded()) {
      void this.checkNearbyMarkerAlerts(pos.mapX, pos.mapY, true);
    }
  }

  updateAlertOnlyActive(onlyActive: boolean): void {
    const flag = !!onlyActive;
    this.activeProfile.update((p) => ({
      ...p,
      alerts: {
        ...p.alerts,
        onlyActiveMarkers: flag
      }
    }));
    const pos = this.projectedPosition() ?? this.lastPlottedMapPos();
    if (pos && this.isDesktop && this.mapLoaded() && this.activeProfile().alerts.enableProximityAlerts) {
      void this.checkNearbyMarkerAlerts(pos.mapX, pos.mapY, true);
    }
  }

  updateAlertRadius(rawValue: number | string): void {
    const parsed = Number(rawValue);
    if (!Number.isFinite(parsed)) {
      return;
    }
    const clamped = Math.max(10, Math.min(2000, Math.round(parsed)));
    this.activeProfile.update((p) => ({
      ...p,
      alerts: {
        ...p.alerts,
        radiusDistance: clamped
      }
    }));

    const activeItem = this.activeProximityMarker();
    const currentHighlight = activeItem ? activeItem.color || FALLBACK_ALERT_COLOR : null;
    this.syncProximityRadiusOverlay(currentHighlight);

    if (!this.isDesktop || !this.mapLoaded() || !this.activeProfile().alerts.enableProximityAlerts) {
      return;
    }
    if (this.radiusCheckTimer) {
      clearTimeout(this.radiusCheckTimer);
    }
    this.radiusCheckTimer = setTimeout(() => {
      this.radiusCheckTimer = null;
      const pos = this.projectedPosition() ?? this.lastPlottedMapPos();
      if (pos) {
        void this.checkNearbyMarkerAlerts(pos.mapX, pos.mapY, true);
      }
    }, 120);
  }

  dismissWebProximityBanner(): void {
    this.webProximityDismissed.set(true);
  }

  private stopCarouselTimer(): void {
    if (this.carouselTimer) {
      clearInterval(this.carouselTimer);
      this.carouselTimer = null;
    }
  }

  private restartCarouselTimerIfNeeded(): void {
    this.stopCarouselTimer();
    if (this.carouselOrderIds.length > 1 && this.activeProfile().alerts?.enableProximityAlerts) {
      this.carouselTimer = setInterval(() => {
        this.advanceProximityCarousel();
      }, PROXIMITY_CAROUSEL_INTERVAL_MS);
    }
  }

  private clearProximityCarouselState(): void {
    this.stopCarouselTimer();
    if (this.pillFadeTimer) {
      clearTimeout(this.pillFadeTimer);
      this.pillFadeTimer = null;
    }
    this.carouselOrderIds = [];
    this.carouselActiveId = null;
    this.pendingPillItem = null;
    this.proximityBannerDismissed = false;
    this.webProximityDismissed.set(false);
    this.proximityPillFading.set(false);
    this.nearbyMarkers.set([]);
    this.activeProximityMarker.set(null);
    this.pushProximityBanner(null, 0);
  }

  private pushProximityBanner(item: NearbyMapMarker | null, extraCount: number): void {
    if (!this.isDesktop || !window.gameLiveMapDesktop?.setMapProximityBanner) {
      return;
    }
    if (!item || !this.activeProfile().alerts?.enableProximityAlerts || !this.mapLoaded()) {
      void window.gameLiveMapDesktop.setMapProximityBanner({ visible: false });
      return;
    }
    void window.gameLiveMapDesktop.setMapProximityBanner({
      visible: true,
      id: item.id,
      label: item.label,
      distancePx: item.distancePx,
      distanceMap: item.distanceMap,
      extraCount,
      borderColor: item.color || FALLBACK_ALERT_COLOR
    });
  }

  private applyActiveCarouselItem(
    item: NearbyMapMarker,
    totalCount: number,
    animateSwap: boolean
  ): void {
    const prevId = this.carouselActiveId;
    this.carouselActiveId = item.id;
    const highlightColor = item.color || FALLBACK_ALERT_COLOR;
    const extraCount = Math.max(0, totalCount - 1);

    this.pendingPillItem = item;
    if (animateSwap && prevId && prevId !== item.id) {
      if (this.pillFadeTimer) {
        clearTimeout(this.pillFadeTimer);
      }
      this.proximityPillFading.set(true);
      this.pillFadeTimer = setTimeout(() => {
        this.pillFadeTimer = null;
        this.activeProximityMarker.set(this.pendingPillItem ?? item);
        this.proximityPillFading.set(false);
      }, 240);
    } else if (!this.proximityPillFading()) {
      this.activeProximityMarker.set(item);
    }

    this.syncProximityRadiusOverlay(highlightColor);
    this.pushProximityBanner(this.proximityBannerDismissed ? null : item, extraCount);
  }

  private advanceProximityCarousel(): void {
    const list = this.nearbyMarkers();
    if (!this.activeProfile().alerts?.enableProximityAlerts || list.length <= 1 || this.carouselOrderIds.length <= 1) {
      this.stopCarouselTimer();
      return;
    }
    const byId = new Map(list.map((m) => [m.id, m]));
    this.carouselOrderIds = this.carouselOrderIds.filter((id) => byId.has(id));
    if (this.carouselOrderIds.length <= 1) {
      this.stopCarouselTimer();
      return;
    }
    const currIdx = this.carouselOrderIds.indexOf(this.carouselActiveId ?? '');
    const nextIdx = (currIdx + 1) % this.carouselOrderIds.length;
    const nextItem = byId.get(this.carouselOrderIds[nextIdx]);
    if (nextItem) {
      this.applyActiveCarouselItem(nextItem, this.carouselOrderIds.length, true);
    }
  }

  private updateProximityCarousel(nearby: NearbyMapMarker[]): void {
    if (!nearby.length || !this.activeProfile().alerts?.enableProximityAlerts) {
      this.clearProximityCarouselState();
      this.syncProximityRadiusOverlay(null);
      return;
    }

    this.nearbyMarkers.set(nearby);
    const byId = new Map(nearby.map((m) => [m.id, m]));

    // Preserva a ordem circular dos itens que continuam no raio e acrescenta novos ao final do anel
    const nextRing = this.carouselOrderIds.filter((id) => byId.has(id));
    const ringSet = new Set(nextRing);
    for (const marker of nearby) {
      if (!ringSet.has(marker.id)) {
        nextRing.push(marker.id);
        ringSet.add(marker.id);
      }
    }
    const prevActiveIdx = this.carouselActiveId ? this.carouselOrderIds.indexOf(this.carouselActiveId) : -1;
    this.carouselOrderIds = nextRing;

    if (this.carouselActiveId && byId.has(this.carouselActiveId)) {
      const updatedCurrent = byId.get(this.carouselActiveId)!;
      this.applyActiveCarouselItem(updatedCurrent, nextRing.length, false);
      if (nextRing.length > 1 && !this.carouselTimer) {
        this.restartCarouselTimerIfNeeded();
      } else if (nextRing.length <= 1 && this.carouselTimer) {
        this.stopCarouselTimer();
      }
      return;
    }

    // Primeiro item detectado ou o item exibido acabou de sair do raio: avança suavemente no círculo
    const fallbackIdx = prevActiveIdx >= 0 ? prevActiveIdx % nextRing.length : 0;
    const nextActive = byId.get(nextRing[fallbackIdx]) ?? nearby[0];
    const hadPreviousActive = this.carouselActiveId !== null;
    this.applyActiveCarouselItem(nextActive, nextRing.length, hadPreviousActive);
    this.restartCarouselTimerIfNeeded();
  }

  private getCurrentRadiusDeltas(refLat?: number): {
    radiusDistance: number;
    deltaMapX: number;
    deltaMapY: number;
  } {
    const profile = this.activeProfile();
    const radiusDistance = profile.alerts?.radiusDistance ?? 120;
    const lat =
      refLat ??
      this.projectedPosition()?.mapY ??
      this.lastPlottedMapPos()?.mapY ??
      this.mapEngineInfo().center?.mapY;
    const deltas = computeRadiusMapDeltas(
      radiusDistance,
      profile.calibration,
      this.mapEngineInfo().mapBounds,
      lat
    );
    return {
      radiusDistance,
      deltaMapX: deltas.deltaMapX,
      deltaMapY: deltas.deltaMapY
    };
  }

  private syncProximityRadiusOverlay(activeColor?: string | null, refLat?: number): void {
    if (!this.isDesktop || !window.gameLiveMapDesktop?.setMapProximityRadius) {
      return;
    }
    const alerts = this.activeProfile().alerts;
    const hasMarker =
      this.hasPlottedMarker() ||
      this.projectedPosition() !== null ||
      this.lastPlottedMapPos() !== null;
    const visible = !!alerts?.enableProximityAlerts && this.mapLoaded() && hasMarker;
    const radiusCfg = this.getCurrentRadiusDeltas(refLat);
    void window.gameLiveMapDesktop.setMapProximityRadius({
      visible,
      radiusDistance: radiusCfg.radiusDistance,
      deltaMapX: radiusCfg.deltaMapX,
      deltaMapY: radiusCfg.deltaMapY,
      activeColor: visible ? (activeColor ?? null) : null
    });
  }

  private async checkNearbyMarkerAlerts(
    mapX: number,
    mapY: number,
    forceImmediate = false
  ): Promise<void> {
    if (!window.gameLiveMapDesktop?.findNearbyMarkers) {
      return;
    }
    if (this.proximityCheckPending) {
      if (forceImmediate) {
        this.queuedImmediateCheck = { mapX, mapY };
      }
      return;
    }
    const now = Date.now();
    if (!forceImmediate && now - this.lastProximityCheckMs < PROXIMITY_CHECK_INTERVAL_MS) {
      return;
    }
    this.lastProximityCheckMs = now;
    this.proximityCheckPending = true;
    try {
      const alerts = this.activeProfile().alerts;
      if (!alerts?.enableProximityAlerts) {
        this.clearProximityCarouselState();
        this.syncProximityRadiusOverlay(null);
        return;
      }
      const radiusCfg = this.getCurrentRadiusDeltas(mapY);
      const nearby = await window.gameLiveMapDesktop.findNearbyMarkers({
        mapX,
        mapY,
        radiusDistance: radiusCfg.radiusDistance,
        deltaMapX: radiusCfg.deltaMapX,
        deltaMapY: radiusCfg.deltaMapY,
        onlyActive: alerts.onlyActiveMarkers ?? true
      });
      this.updateProximityCarousel(nearby);
    } finally {
      this.proximityCheckPending = false;
      if (this.queuedImmediateCheck) {
        const next = this.queuedImmediateCheck;
        this.queuedImmediateCheck = null;
        void this.checkNearbyMarkerAlerts(next.mapX, next.mapY, true);
      }
    }
  }

  dismissToast(): void {
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
    this.feedbackMessage.set('');
    this.feedbackBorderColor.set('');
  }

  private notify(msg: string, borderColor?: string): void {
    if (this.isDesktop && window.gameLiveMapDesktop?.showMapToast) {
      void window.gameLiveMapDesktop.showMapToast(msg, borderColor).then((shown) => {
        if (!shown) {
          this.showAngularToast(msg, borderColor);
        } else {
          this.dismissToast();
        }
      });
      return;
    }
    this.showAngularToast(msg, borderColor);
  }

  private showAngularToast(msg: string, borderColor?: string): void {
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
    }
    this.feedbackBorderColor.set(borderColor ?? '');
    this.feedbackMessage.set(msg);
    this.toastTimer = setTimeout(() => {
      this.feedbackMessage.set('');
      this.feedbackBorderColor.set('');
      this.toastTimer = null;
    }, 3600);
  }
}
