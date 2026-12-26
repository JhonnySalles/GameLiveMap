import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  ConversionResultItem,
  GTA3MAP_URL,
  GTASAMAP_URL,
  GTAVCMAP_URL,
  GameSaveKey,
  InspectedSaveSlot,
  SaveSourceInspection
} from './save-converter.model';
import { SaveConverterService } from './save-converter.service';

@Component({
  selector: 'app-save-converter',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './save-converter.component.html',
  styleUrl: './save-converter.component.scss'
})
export class SaveConverterComponent {
  private readonly converterService = inject(SaveConverterService);

  readonly isDesktopSupported = this.converterService.isDesktopSupported;
  readonly isDragging = signal<boolean>(false);
  readonly loading = signal<boolean>(false);
  readonly converting = signal<boolean>(false);
  readonly inspection = signal<SaveSourceInspection | null>(null);
  readonly selectedSlotIds = signal<string[]>([]);
  readonly overwriteExisting = signal<boolean>(false);
  readonly standaloneSlotOverride = signal<number>(1);
  readonly errorMessage = signal<string>('');
  readonly results = signal<ConversionResultItem[]>([]);

  readonly slotNumbers = [1, 2, 3, 4, 5, 6, 7, 8];

  readonly convertibleCount = computed(() => {
    const info = this.inspection();
    if (!info?.ok) {
      return 0;
    }
    return info.slots.filter((s) => s.canConvert).length;
  });

  readonly selectedCount = computed(() => this.selectedSlotIds().length);

  readonly detectedGamesSummary = computed(() => {
    const info = this.inspection();
    if (!info?.ok || info.slots.length === 0) {
      return '';
    }
    const labels = new Set(info.slots.map((s) => this.getGameShortLabel(s.gameKey)));
    return [...labels].join(', ');
  });

  readonly primaryMapTarget = computed(() => {
    const okResults = this.results().filter((r) => r.ok && r.jeanRopkeUrl);
    if (okResults.length > 0) {
      return {
        label: `Abrir ${this.getGameShortLabel(okResults[0].gameKey)} (JeanRopke)`,
        url: okResults[0].jeanRopkeUrl
      };
    }
    const info = this.inspection();
    const firstSlot = info?.slots?.[0];
    if (firstSlot?.jeanRopkeUrl) {
      return {
        label: `Abrir ${this.getGameShortLabel(firstSlot.gameKey)} (JeanRopke)`,
        url: firstSlot.jeanRopkeUrl
      };
    }
    return {
      label: 'Abrir GTASAMap (JeanRopke)',
      url: GTASAMAP_URL
    };
  });

  readonly hasTargetConflict = computed(() => {
    const info = this.inspection();
    if (!info?.ok) {
      return false;
    }
    const selected = new Set(this.selectedSlotIds());
    return info.slots.some((s) => selected.has(s.id) && (s.targetExists || s.sameAsSource));
  });

  async selectFile(): Promise<void> {
    this.errorMessage.set('');
    const filePath = await this.converterService.pickSaveFile();
    if (!filePath) {
      return;
    }
    await this.loadAndInspectPath(filePath);
  }

  onDragOver(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.isDragging.set(true);
  }

  onDragLeave(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.isDragging.set(false);
  }

  async onDrop(event: DragEvent): Promise<void> {
    event.preventDefault();
    event.stopPropagation();
    this.isDragging.set(false);

    const file = event.dataTransfer?.files?.[0];
    if (!file) {
      return;
    }
    const resolvedPath = this.converterService.getPathForDroppedFile(file);
    if (!resolvedPath) {
      this.errorMessage.set(
        'Não foi possível obter o caminho local do arquivo. Use o botão "Selecionar Arquivo (.ps2 / save)".'
      );
      return;
    }
    await this.loadAndInspectPath(resolvedPath);
  }

  async loadAndInspectPath(filePath: string): Promise<void> {
    this.loading.set(true);
    this.errorMessage.set('');
    this.results.set([]);
    this.inspection.set(null);
    this.selectedSlotIds.set([]);

    try {
      const info = await this.converterService.inspectFile(filePath);
      this.inspection.set(info);
      if (!info.ok) {
        this.errorMessage.set(info.error || 'Falha ao ler o arquivo informado.');
        return;
      }

      const defaults = info.slots.filter((s) => s.selectedByDefault).map((s) => s.id);
      this.selectedSlotIds.set(defaults);

      if (info.sourceKind === 'standalone-b' && info.slots[0]?.slot) {
        this.standaloneSlotOverride.set(info.slots[0].slot);
      }
      if (info.slots.length === 0) {
        this.errorMessage.set(
          'Nenhum save dos jogos GTA suportados (GTA III, GTA Vice City ou GTA San Andreas) foi encontrado neste Memory Card.'
        );
      }
    } finally {
      this.loading.set(false);
    }
  }

  isSlotSelected(slotId: string): boolean {
    return this.selectedSlotIds().includes(slotId);
  }

  toggleSlotSelection(slot: InspectedSaveSlot): void {
    if (!slot.canConvert) {
      return;
    }
    const current = new Set(this.selectedSlotIds());
    if (current.has(slot.id)) {
      current.delete(slot.id);
    } else {
      current.add(slot.id);
    }
    this.selectedSlotIds.set([...current]);
  }

  selectAllConvertible(): void {
    const info = this.inspection();
    if (!info?.ok) {
      return;
    }
    this.selectedSlotIds.set(info.slots.filter((s) => s.canConvert).map((s) => s.id));
  }

  clearSelection(): void {
    this.selectedSlotIds.set([]);
  }

  updateStandaloneSlot(rawSlot: number | string): void {
    const num = Number(rawSlot);
    if (Number.isInteger(num) && num >= 1 && num <= 8) {
      this.standaloneSlotOverride.set(num);
    }
  }

  getTargetFilePrefix(gameKey: GameSaveKey): string {
    switch (gameKey) {
      case 'gta3':
        return 'GTA3sf';
      case 'gtavc':
        return 'GTAVCsf';
      default:
        return 'GTASAsf';
    }
  }

  getGameShortLabel(gameKey: GameSaveKey): string {
    switch (gameKey) {
      case 'gta3':
        return 'GTA III';
      case 'gtavc':
        return 'GTA Vice City';
      default:
        return 'GTA San Andreas';
    }
  }

  async convertSelected(): Promise<void> {
    const info = this.inspection();
    if (!info?.ok || this.selectedSlotIds().length === 0) {
      return;
    }

    this.converting.set(true);
    this.errorMessage.set('');
    this.results.set([]);

    try {
      const response = await this.converterService.convertSaves({
        sourcePath: info.sourcePath,
        selectedSlotIds: this.selectedSlotIds(),
        overwriteExisting: this.overwriteExisting(),
        overrideSlotForStandalone:
          info.sourceKind === 'standalone-b' ? this.standaloneSlotOverride() : undefined
      });
      this.results.set(response.results);
      if (!response.ok && response.error) {
        this.errorMessage.set(response.error);
      }
    } finally {
      this.converting.set(false);
    }
  }

  async showInFolder(outputPath: string): Promise<void> {
    await this.converterService.showItemInFolder(outputPath);
  }

  async openJeanRopkeMap(url?: string): Promise<void> {
    await this.converterService.openJeanRopkeMap(url || this.primaryMapTarget().url);
  }

  async openGtaSaMap(): Promise<void> {
    await this.converterService.openJeanRopkeMap(GTASAMAP_URL);
  }

  getMapQuickLinks(): Array<{ label: string; url: string }> {
    return [
      { label: 'GTAIIIMap', url: GTA3MAP_URL },
      { label: 'GTAVCMap', url: GTAVCMAP_URL },
      { label: 'GTASAMap', url: GTASAMAP_URL }
    ];
  }

  getStatusBadgeClass(status: InspectedSaveSlot['status']): string {
    switch (status) {
      case 'ready-ps2':
      case 'ready-ps2-ntscu':
        return 'badge-ready';
      case 'already-pc':
      case 'already-pc-v10':
        return 'badge-pc';
      case 'unsupported-layout':
        return 'badge-warn';
      default:
        return 'badge-err';
    }
  }

  getStatusBadgeLabel(status: InspectedSaveSlot['status']): string {
    switch (status) {
      case 'ready-ps2':
        return 'PS2';
      case 'ready-ps2-ntscu':
        return 'PS2 NTSC-U';
      case 'already-pc':
        return 'PC Classic';
      case 'already-pc-v10':
        return 'PC v1.0';
      case 'unsupported-layout':
        return 'Layout incompatível';
      default:
        return 'Inválido';
    }
  }

  formatBytes(bytes: number): string {
    if (bytes >= 1024 * 1024) {
      return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
    }
    return `${bytes.toLocaleString('pt-BR')} bytes`;
  }
}
