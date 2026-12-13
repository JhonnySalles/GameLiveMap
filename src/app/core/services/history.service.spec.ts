import { TestBed } from '@angular/core/testing';
import { GameProfile, createInitialProfile } from '../models/game-profile.model';
import { MapHubComponent } from '../../features/map-hub/map-hub.component';
import { HistoryService } from './history.service';

describe('HistoryService & MapHubComponent Persistence', () => {
  let service: HistoryService;

  beforeEach(async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({
      imports: [MapHubComponent]
    }).compileComponents();
    service = TestBed.inject(HistoryService);
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('deve salvar todos os blocos de configuração da tela sem gravar conexão do emulador', () => {
    const profile: GameProfile = {
      ...createInitialProfile(),
      id: 'profile-gta-vc-custom',
      title: 'GTA Vice City - 100%',
      mapUrl: 'https://mapgenie.io/grand-theft-auto-vice-city/maps/vice-city',
      provider: 'MapGenie',
      emulator: 'pcsx2',
      host: '192.168.0.50',
      port: 28011,
      executablePath: 'C:\\PCSX2\\pcsx2-qt.exe',
      gameId: 'SLUS-20552',
      gameHash: '248e6126',
      presetId: 'slus-20552',
      playerIconId: 'radar-green',
      keepIconVisible: true,
      worldDimensions: {
        minX: -2400,
        maxX: 1600,
        minY: -2000,
        maxY: 2000,
        width: 4000,
        height: 4000
      },
      autoFitWorldBounds: false,
      memoryConfig: {
        resolverType: 'gtavc-renderware',
        addressHex: '0x005D13C0',
        isPointer: true,
        matrixPointerOffset: '0x14',
        offsetX: '0x30',
        offsetY: '0x34',
        offsetZ: '0x38',
        offsetAngle: '0x10',
        offsetForwardX: '0x10',
        offsetForwardY: '0x14',
        inVehicleFlagOffset: '0x3C0',
        inVehicleFlagMask: 255,
        vehiclePointerOffset: '0x3BC',
        remotePointerAddressHex: '0x005D13C4',
        dataType: 'float32',
        pollIntervalMs: 120
      },
      calibration: {
        scaleX: 0.045,
        scaleY: -0.045,
        baseGameX: 120.5,
        baseGameY: -340.25,
        baseMapX: -0.5123,
        baseMapY: 0.7234,
        adjustOffsetX: 0.015,
        adjustOffsetY: -0.022,
        projectionMode: 'mercator'
      },
      alerts: {
        enableProximityAlerts: true,
        onlyActiveMarkers: false,
        radiusDistance: 135
      },
      scannerConfig: {
        startHex: '0x00200000',
        endHex: '0x01800000',
        exactValue: '42.5'
      },
      testCoords: {
        mapX: '-12.34',
        mapY: '56.78'
      }
    };

    const saved = service.saveProfile(profile);

    // Conexão do emulador não deve ser gravada no histórico
    expect(saved.emulator).toBeUndefined();
    expect(saved.host).toBeUndefined();
    expect(saved.port).toBeUndefined();
    expect(saved.executablePath).toBeUndefined();

    // Todos os demais pontos de configuração devem ser preservados integralmente
    expect(saved.title).toBe('GTA Vice City - 100%');
    expect(saved.mapUrl).toBe('https://mapgenie.io/grand-theft-auto-vice-city/maps/vice-city');
    expect(saved.provider).toBe('MapGenie');
    expect(saved.presetId).toBe('slus-20552');
    expect(saved.gameId).toBe('SLUS-20552');
    expect(saved.gameHash).toBe('248e6126');
    expect(saved.playerIconId).toBe('radar-green');
    expect(saved.keepIconVisible).toBeTrue();
    expect(saved.autoFitWorldBounds).toBeFalse();
    expect(saved.worldDimensions?.minX).toBe(-2400);
    expect(saved.memoryConfig.resolverType).toBe('gtavc-renderware');
    expect(saved.memoryConfig.addressHex).toBe('0x005D13C0');
    expect(saved.memoryConfig.pollIntervalMs).toBe(120);
    expect(saved.calibration.scaleX).toBe(0.045);
    expect(saved.calibration.adjustOffsetX).toBe(0.015);
    expect(saved.calibration.projectionMode).toBe('mercator');
    expect(saved.alerts).toEqual({
      enableProximityAlerts: true,
      onlyActiveMarkers: false,
      radiusDistance: 135
    });
    expect(saved.scannerConfig).toEqual({
      startHex: '0x00200000',
      endHex: '0x01800000',
      exactValue: '42.5'
    });
    expect(saved.testCoords).toEqual({
      mapX: '-12.34',
      mapY: '56.78'
    });

    const exported = JSON.parse(service.exportJson()) as Record<string, unknown>[];
    expect(exported.length).toBe(1);
    expect('emulator' in exported[0]).toBeFalse();
    expect('executablePath' in exported[0]).toBeFalse();
  });

  it('deve normalizar perfis legados ou parciais e migrar radiusPx antigo para radiusDistance', () => {
    const legacyRaw = JSON.stringify([
      {
        id: 'legacy-1',
        title: 'Perfil Antigo',
        mapUrl: 'https://jeanropke.github.io/GTAIIIMap/',
        provider: 'JeanRopke',
        alerts: {
          enableProximityAlerts: true,
          onlyActiveMarkers: true,
          radiusPx: 50
        }
      },
      {
        id: 'legacy-2',
        title: 'Perfil Sem Alertas',
        mapUrl: 'https://jeanropke.github.io/GTAVCMap/',
        provider: 'JeanRopke'
      }
    ]);

    const count = service.importJson(legacyRaw);
    expect(count).toBe(2);

    const legacyWithPx = service.profiles().find((p) => p.id === 'legacy-1')!;
    expect(legacyWithPx.alerts.radiusDistance).toBe(120);

    const legacyEmpty = service.profiles().find((p) => p.id === 'legacy-2')!;
    expect(legacyEmpty.playerIconId).toBe('arrow-cyan');
    expect(legacyEmpty.keepIconVisible).toBeFalse();
    expect(legacyEmpty.alerts.enableProximityAlerts).toBeFalse();
    expect(legacyEmpty.alerts.onlyActiveMarkers).toBeTrue();
    expect(legacyEmpty.alerts.radiusDistance).toBe(120);
    expect(legacyEmpty.memoryConfig.addressHex).toBeTruthy();
    expect(legacyEmpty.calibration.scaleX).toBe(1);
  });

  it('deve capturar e restaurar todos os controles de tela no MapHubComponent preservando o emulador da sessão', () => {
    const fixture = TestBed.createComponent(MapHubComponent);
    const comp = fixture.componentInstance;
    spyOn(window, 'open'); // Evita abrir aba real durante loadMap() no ambiente Web de teste

    // Configura todos os setores da tela
    comp.updateProfileTextField('title', 'GTA SA — Coleta');
    comp.updateProfileTextField('mapUrl', 'https://mapgenie.io/grand-theft-auto-san-andreas/maps/san-andreas');
    comp.selectedPresetId.set('slus-20946');
    comp.updateMemoryConfigField('resolverType', 'gtasa-renderware');
    comp.updateMemoryConfigField('isPointer', true);
    comp.updateMemoryConfigField('addressHex', '0x007095D0');
    comp.updateMemoryConfigField('matrixPointerOffset', '0x14');
    comp.updateMemoryConfigField('offsetX', '0x30');
    comp.updateMemoryConfigField('offsetY', '0x34');
    comp.updateMemoryConfigField('offsetZ', '0x38');
    comp.updateMemoryPollInterval(95);
    comp.scanStartHex.set('0x00300000');
    comp.scanEndHex.set('0x01F00000');
    comp.scanExactValue.set('128');

    comp.activeProfile.update((p) => ({
      ...p,
      playerIconId: 'star-violet',
      worldDimensions: { minX: -3000, maxX: 3000, minY: -3000, maxY: 3000, width: 6000, height: 6000 },
      autoFitWorldBounds: false
    }));
    comp.updateKeepIconVisible(true);
    comp.updateCalibrationField('scaleX', 0.031);
    comp.updateCalibrationField('scaleY', -0.031);
    comp.updateCalibrationField('adjustOffsetX', 1.25);
    comp.updateCalibrationField('adjustOffsetY', -2.5);
    comp.testCoordX.set('15.5');
    comp.testCoordY.set('-22.4');

    comp.updateAlertEnabled(true);
    comp.updateAlertOnlyActive(false);
    comp.updateAlertRadius(180);

    // Salva no histórico
    comp.saveCurrentToHistory(false);
    const savedItem = service.profiles()[0];
    expect(savedItem).toBeTruthy();

    // Muda o emulador da sessão atual e zera/altera todos os campos da tela
    comp.onEmulatorChange('retroarch');
    comp.updateProfileTextField('host', '10.0.0.8');
    comp.updateEmulatorPort(55355);
    comp.activeProfile.update((p) => ({ ...p, executablePath: 'D:\\RetroArch\\retroarch.exe' }));

    comp.updateProfileTextField('title', 'Outro Mapa');
    comp.selectedPresetId.set('');
    comp.updateMemoryConfigField('resolverType', 'generic');
    comp.updateMemoryConfigField('addressHex', '0x00100000');
    comp.scanStartHex.set('0x00100000');
    comp.updateKeepIconVisible(false);
    comp.updateCalibrationField('scaleX', 1);
    comp.updateCalibrationField('adjustOffsetX', 0);
    comp.testCoordX.set('0');
    comp.updateAlertEnabled(false);
    comp.updateAlertRadius(40);

    // Restaura do histórico
    comp.loadFromHistory(savedItem);

    const restored = comp.activeProfile();
    // Emulador da sessão atual preservado
    expect(restored.emulator).toBe('retroarch');
    expect(restored.host).toBe('10.0.0.8');
    expect(restored.port).toBe(55355);
    expect(restored.executablePath).toBe('D:\\RetroArch\\retroarch.exe');

    // Todos os demais campos restaurados
    expect(restored.title).toBe('GTA SA — Coleta');
    expect(comp.selectedPresetId()).toBe('slus-20946');
    expect(restored.memoryConfig.resolverType).toBe('gtasa-renderware');
    expect(restored.memoryConfig.addressHex).toBe('0x007095D0');
    expect(restored.memoryConfig.matrixPointerOffset).toBe('0x14');
    expect(restored.memoryConfig.pollIntervalMs).toBe(95);
    expect(comp.scanStartHex()).toBe('0x00300000');
    expect(comp.scanEndHex()).toBe('0x01F00000');
    expect(comp.scanExactValue()).toBe('128');

    expect(restored.playerIconId).toBe('star-violet');
    expect(restored.keepIconVisible).toBeTrue();
    expect(restored.worldDimensions?.minX).toBe(-3000);
    expect(restored.calibration.scaleX).toBe(0.031);
    expect(restored.calibration.adjustOffsetX).toBe(1.25);
    expect(restored.calibration.adjustOffsetY).toBe(-2.5);
    expect(comp.testCoordX()).toBe('15.5');
    expect(comp.testCoordY()).toBe('-22.4');

    expect(restored.alerts.enableProximityAlerts).toBeTrue();
    expect(restored.alerts.onlyActiveMarkers).toBeFalse();
    expect(restored.alerts.radiusDistance).toBe(180);
  });
});

