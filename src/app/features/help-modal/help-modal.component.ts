import { Component, inject, output, signal } from '@angular/core';
import { LoggerService } from '../../core/services/logger.service';
import { PlatformService } from '../../core/services/platform.service';

type HelpTab = 'geral' | 'pcsx2' | 'retroarch' | 'memoria' | 'mobile';

@Component({
  selector: 'app-help-modal',
  standalone: true,
  templateUrl: './help-modal.component.html',
  styleUrl: './help-modal.component.scss'
})
export class HelpModalComponent {
  readonly logger = inject(LoggerService);
  private readonly platformService = inject(PlatformService);

  readonly closed = output<void>();
  readonly activeTab = signal<HelpTab>('geral');
  readonly isDesktop = this.platformService.isDesktop;

  setTab(tab: HelpTab): void {
    this.activeTab.set(tab);
  }

  async openLogsFolder(): Promise<void> {
    await this.logger.openLogsFolder();
  }

  exportLogs(): void {
    this.logger.exportSessionLogs();
  }
}

