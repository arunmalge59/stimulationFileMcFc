import { Component, computed, inject } from '@angular/core';
import { Store } from '../store';

@Component({
  selector: 'app-download-tab',
  template: `
    <div class="card">
      <h2>Download</h2>
      <div class="summary">
        @for (t of tiles(); track t[0]) { <div><b>{{ t[1] }}</b><span>{{ t[0] }}</span></div> }
        @for (w of store.status()?.warnings ?? []; track $index) { <div class="warnbox" style="grid-column:1/-1">{{ w }}</div> }
      </div>
      <div class="row">
        <label><input type="checkbox" [checked]="store.incOe()" (change)="store.setIncludeOe($any($event.target).checked)"> Add OE / Extraction (new orders) files</label>
      </div>
      <div class="row"><a class="btn big" [href]="href()">Download Stimulation file (.xlsx)</a></div>
      <p class="hint">The workbook has the same layout as the team's Stimulation file. The PO received and FC rows are filled. Selection Qty, PCD and Sel GAP (live formula: all PO + all FC - Selection Qty) are on the Cumulative row. Everything else (Total Plan, G.TTL, Difference, Stock, Production, Oct, Nov) and the top section stay empty for the team.</p>
    </div>
    <div class="card danger">
      <h2>Start again</h2>
      <p class="hint">Clears all uploaded files and edits (the Merchants table is kept). Refreshing the page does the same.</p>
      <button class="btn ghost" (click)="store.resetAll()">Clear all data</button>
    </div>
  `,
})
export class DownloadTab {
  store = inject(Store);
  href = computed(() => `/api/download?include_oe=${this.store.incOe() ? 1 : 0}`);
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
