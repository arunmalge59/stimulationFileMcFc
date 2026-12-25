import { Component, computed, inject } from '@angular/core';
import { Store } from '../store';

@Component({
  selector: 'app-download-tab',
  templateUrl: './download-tab.html',
})
export class DownloadTab {
  store = inject(Store);
  href = computed(() => `/api/download?include_oe=${this.store.incOe() ? 1 : 0}`);
  units(values: string[]): string {
    return values.map((u) => `Unit ${u}`).join(', ');
  }
  tiles = computed<[string, string | number][]>(() => {
    const s = this.store.status();
    if (!s) return [];
    return [
      ['Styles', s.coverage.length],
      ['With PO data', s.coverage.filter((c) => c.has_po).length],
      ['With forecast', s.coverage.filter((c) => c.has_fc).length],
      ['First week', s.first_week || '-'],
      ['Weekly columns', s.n_weeks || '-'],
    ];
  });
}
