import { Component, computed, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  GameProfile,
  PLAYER_ICONS,
  PlayerIconOption,
  QUICK_MAP_PRESETS,
  QuickMapPreset,
  createInitialProfile
} from '../../core/models/game-profile.model';
import {
  EmulatorType,
  ScanCondition,
  projectGameToMap
} from '../../core/models/telemetry.model';
import { HistoryService } from '../../core/services/history.service';
import {
  EmulatorBridgeService,
  MapEngineInfo,
  OpenWindowProcess,
  PlatformService
} from '../../core/services/platform.service';
import { HelpModalComponent } from '../help-modal/help-modal.component';

const DRAWER_WIDTH_PX = 410;
const PROXIMITY_CHECK_INTERVAL_MS = 700;
const MARKER_ALERT_COOLDOWN_MS = 15000;
const FALLBACK_ALERT_COLOR = '#facc15';

@Component({
  selector: 'app-map-hub',
  standalone: true,
  imports: [FormsModule, HelpModalComponent],
  templateUrl: './map-hub.component.html',
  styleUrl: './map-hub.component.scss'
})
export class MapHubComponent {
  private readonly historyService = inject(HistoryService);
  private readonly platformService = inject(PlatformService);
  readonly bridge = inject(EmulatorBridgeService);

  readonly drawerOpen = signal<boolean>(false);
  readonly historyTabOpen = signal<boolean>(false);
  readonly helpOpen = signal<boolean>(false);
  readonly openWindowsVisible = signal<boolean>(false);
  readonly openWindowsLoading = signal<boolean>(false);
  readonly openWindows = signal<OpenWindowProcess[]>([]);
  readonly presets = QUICK_MAP_PRESETS;
  readonly playerIcons = PLAYER_ICONS;
  readonly history = this.historyService.profiles;
  readonly platform = this.platformService.platform;
  readonly isDesktop = this.platformService.isDesktop;

  readonly activeProfile = signal<GameProfile>(createInitialProfile());
  readonly mapLoaded = signal<boolean>(false);
  readonly hasPlottedMarker = signal<boolean>(false);
  readonly mapEngineInfo = signal<MapEngineInfo>({ detected: false, engine: 'none' });
  readonly testCoordX = signal<string>('0');
  readonly testCoordY = signal<string>('0');
  readonly feedbackMessage = signal<string>('');
  readonly feedbackBorderColor = signal<string>('');
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private historyDragStartX: number | null = null;
  private historyDragHandled = false;
  private lastProximityCheckMs = 0;
  private proximityCheckPending = false;
  private readonly alertCooldowns = new Map<string, number>();

  // Campos auxiliares do Scanner de Memória (item 1.5)
  readonly scanExactValue = signal<string>('0');
  readonly scanStartHex = signal<string>('0x00100000');
  readonly scanEndHex = signal<string>('0x02000000');
  readonly activeScanKey = signal<string | null>(null);
  readonly remoteWsUrl = signal<string>('ws://192.168.0.10:8765');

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
      if (pos && window.gameLiveMapDesktop?.updateMapMarker) {
        void window.gameLiveMapDesktop.updateMapMarker({
          mapX: pos.mapX,
          mapY: pos.mapY,
          angle: pos.angle,
          iconFileName: icon.fileName,
          anchorBottom: icon.anchorBottom
        });
      }
      if (pos && this.isDesktop && this.mapLoaded() && this.activeProfile().alerts?.enableProximityAlerts) {
        void this.checkNearbyMarkerAlerts(pos.mapX, pos.mapY);
      }
    });

    // Escuta o evento de arraste do marcador no mapa (item 2.4 -> atualiza 1.6)
    if (typeof window !== 'undefined' && window.gameLiveMapDesktop?.onMapMarkerDragged) {
      window.gameLiveMapDesktop.onMapMarkerDragged(({ mapX, mapY }) => {
        const tel = this.bridge.telemetry();
        const profile = this.activeProfile();
        const cal = profile.calibration;
        const baseX = tel ? cal.baseMapX + (tel.x - cal.baseGameX) * cal.scaleX : cal.baseMapX;
        const baseY = tel ? cal.baseMapY + (tel.y - cal.baseGameY) * cal.scaleY : cal.baseMapY;
        const newOffsetX = Number((mapX - baseX).toFixed(4));
        const newOffsetY = Number((mapY - baseY).toFixed(4));

        this.activeProfile.update((p) => ({
          ...p,
          calibration: {
            ...p.calibration,
            adjustOffsetX: newOffsetX,
            adjustOffsetY: newOffsetY
          }
        }));
        this.notify(`Diferença atualizada pelo arraste: ΔX=${newOffsetX}, ΔY=${newOffsetY}`);
      });

      window.gameLiveMapDesktop.onMapUrlChanged((url) => {
        this.activeProfile.update((p) => ({ ...p, mapUrl: url }));
      });

      window.gameLiveMapDesktop.onMapEngineInfo?.((info) => {
        this.mapEngineInfo.set(info);
        if (info.center) {
          this.testCoordX.set(info.center.mapX.toFixed(2));
          this.testCoordY.set(info.center.mapY.toFixed(2));
        }
      });
    }
  }

  toggleDrawer(): void {
    const next = !this.drawerOpen();
    this.drawerOpen.set(next);
    if (!next) {
      this.historyTabOpen.set(false);
    }
    this.syncDrawerWidth();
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
  }

  closeHelp(): void {
    this.helpOpen.set(false);
    if (window.gameLiveMapDesktop?.setMapVisible) {
      void window.gameLiveMapDesktop.setMapVisible(true);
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
    const emulator: EmulatorType =
      proc.detectedEmulator ??
      (this.activeProfile().emulator === 'none' ? 'pcsx2' : this.activeProfile().emulator);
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

  async loadMap(): Promise<void> {
    const url = this.activeProfile().mapUrl.trim();
    if (!url) {
      this.notify('Informe a URL de um mapa antes de carregar.');
      return;
    }
    this.mapLoaded.set(true);
    if (window.gameLiveMapDesktop?.setMapVisible) {
      void window.gameLiveMapDesktop.setMapVisible(true);
    }
    this.notify(`Carregando mapa: ${url}`);
    await this.platformService.openMapUrl(url);
  }

  returnToHome(): void {
    this.mapLoaded.set(false);
    if (window.gameLiveMapDesktop?.setMapVisible) {
      void window.gameLiveMapDesktop.setMapVisible(false);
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
        this.activeProfile().emulator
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
    if (p.emulator === 'none') {
      this.notify('Selecione PCSX2 ou RetroArch.');
      return;
    }
    const status = await this.bridge.connectDesktop(p.emulator, p.host, Number(p.port));
    if (status.gameId) {
      this.activeProfile.update((curr) => ({ ...curr, gameId: status.gameId ?? curr.gameId }));
    }
    if (status.connected && status.memoryValid) {
      this.notify(`Vínculo validado com sucesso (${p.emulator.toUpperCase()}).`);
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

  captureMemoryPointAsBase(): void {
    const tel = this.bridge.telemetry();
    if (!tel) {
      this.notify('Nenhuma coordenada lida da memória ainda.');
      return;
    }
    this.activeProfile.update((p) => ({
      ...p,
      calibration: {
        ...p.calibration,
        baseGameX: Number(tel.x.toFixed(4)),
        baseGameY: Number(tel.y.toFixed(4))
      }
    }));
    this.notify(`Ponto base da memória capturado: (${tel.x.toFixed(2)}, ${tel.y.toFixed(2)})`);
  }

  saveCurrentToHistory(asNew = false): void {
    const saved = asNew
      ? this.historyService.saveAsNew(this.activeProfile())
      : this.historyService.saveProfile(this.activeProfile());
    this.activeProfile.set(structuredClone(saved));
    this.notify(`Perfil salvo no histórico: "${saved.title}"`);
  }

  loadFromHistory(item: GameProfile): void {
    this.activeProfile.set(structuredClone(item));
    void this.loadMap();
    this.notify(`Perfil restaurado: "${item.title}"`);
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

  async refreshMapEngine(): Promise<void> {
    if (!window.gameLiveMapDesktop?.getMapEngineInfo) {
      return;
    }
    const info = await window.gameLiveMapDesktop.getMapEngineInfo();
    this.mapEngineInfo.set(info);
    if (info.center) {
      this.testCoordX.set(info.center.mapX.toFixed(2));
      this.testCoordY.set(info.center.mapY.toFixed(2));
    }
    this.notify(
      info.detected
        ? `API do mapa detectada: ${info.engine.toUpperCase()}.`
        : `API do mapa não detectada (${info.diagnostic ?? 'sem detalhes'}).`
    );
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
    if (!window.gameLiveMapDesktop?.updateMapMarker) {
      return;
    }
    const ok = await window.gameLiveMapDesktop.updateMapMarker({
      mapX: x,
      mapY: y,
      iconFileName: icon.fileName,
      anchorBottom: icon.anchorBottom
    });
    if (!ok) {
      await this.refreshMapEngine();
    } else {
      this.hasPlottedMarker.set(true);
      this.notify(`Ponto plotado na API do mapa em (${x}, ${y}).`);
    }
  }

  async plotTestMarkerOnMap(): Promise<void> {
    if (this.isDesktop && !this.mapLoaded()) {
      this.notify('Carregue um mapa primeiro antes de plotar o ícone.');
      return;
    }
    const icon = this.getSelectedIconOption();
    if (!window.gameLiveMapDesktop?.plotTestMarker) {
      this.notify('Plotagem direta no mapa externo disponível no app Windows (.exe).');
      return;
    }
    const ok = await window.gameLiveMapDesktop.plotTestMarker({
      iconFileName: icon.fileName,
      anchorBottom: icon.anchorBottom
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
      this.notify('Ícone plotado pela API do mapa! Arraste-o para ajustar.');
    }
  }

  private async checkNearbyMarkerAlerts(mapX: number, mapY: number): Promise<void> {
    if (this.proximityCheckPending || !window.gameLiveMapDesktop?.findNearbyMarkers) {
      return;
    }
    const now = Date.now();
    if (now - this.lastProximityCheckMs < PROXIMITY_CHECK_INTERVAL_MS) {
      return;
    }
    this.lastProximityCheckMs = now;
    this.proximityCheckPending = true;
    try {
      const alerts = this.activeProfile().alerts;
      const nearby = await window.gameLiveMapDesktop.findNearbyMarkers({
        mapX,
        mapY,
        radiusPx: alerts?.radiusPx ?? 50,
        onlyActive: alerts?.onlyActiveMarkers ?? true
      });
      if (!nearby.length) {
        return;
      }
      const ts = Date.now();
      for (const marker of nearby) {
        const lastAlerted = this.alertCooldowns.get(marker.id) ?? 0;
        if (ts - lastAlerted >= MARKER_ALERT_COOLDOWN_MS) {
          this.alertCooldowns.set(marker.id, ts);
          const borderColor = marker.color || FALLBACK_ALERT_COLOR;
          this.notify(`Evento próximo: ${marker.label} (${marker.distancePx}px)`, borderColor);
          break;
        }
      }
    } finally {
      this.proximityCheckPending = false;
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
