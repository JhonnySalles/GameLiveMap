import { Component, output, signal } from '@angular/core';

type HelpTab = 'geral' | 'pcsx2' | 'retroarch' | 'memoria' | 'mobile';

@Component({
  selector: 'app-help-modal',
  standalone: true,
  templateUrl: './help-modal.component.html',
  styleUrl: './help-modal.component.scss'
})
export class HelpModalComponent {
  readonly closed = output<void>();
  readonly activeTab = signal<HelpTab>('geral');

  setTab(tab: HelpTab): void {
    this.activeTab.set(tab);
  }
}

