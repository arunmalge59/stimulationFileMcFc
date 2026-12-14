import { Component, computed, inject, signal } from '@angular/core';
import { Store } from './store';
import { UploadTab } from './tabs/upload-tab';
import { FilesTab } from './tabs/files-tab';
import { StylesTab } from './tabs/styles-tab';
import { MerchantsTab } from './tabs/merchants-tab';
import { AdjustmentsTab } from './tabs/adjustments-tab';
import { DownloadTab } from './tabs/download-tab';

type TabId = 'upload' | 'files' | 'styles' | 'merch' | 'adjust' | 'download';

@Component({
  selector: 'app-root',
  imports: [UploadTab, FilesTab, StylesTab, MerchantsTab, AdjustmentsTab, DownloadTab],
  templateUrl: './app.html',
})
export class App {
  store = inject(Store);
  tab = signal<TabId>('upload');
  tabs: { id: TabId; label: string }[] = [
    { id: 'upload', label: '1 · Upload' },
    { id: 'files', label: '2 · Loaded files' },
    { id: 'styles', label: '3 · Styles' },
    { id: 'merch', label: '4 · Merchants' },
    { id: 'adjust', label: '5 · Adjustments' },
    { id: 'download', label: '6 · Download' },
  ];
  sub = computed(() => {
    const s = this.store.status();
    if (!s || !s.first_week) return 'Upload the weekly files, check them, download the Stimulation workbook.';
    return `First week column ${s.first_week} · last ${s.last_week}` + (s.fc_week ? ` · forecast week ${s.fc_week}` : '');
  });

  constructor() {
    void this.store.init();
  }
}
