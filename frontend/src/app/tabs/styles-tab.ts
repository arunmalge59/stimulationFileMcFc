import { Component, computed, inject, signal } from '@angular/core';
import { Store, fmt } from '../store';

@Component({
  selector: 'app-styles-tab',
  template: `
    <div class="card">
      <h2>Styles <span class="pill">{{ cov().length }}</span></h2>
      <p class="hint">Click a style to see its weekly numbers. This is a preview of the PO received and FC rows that go into the download.</p>
      <div class="split">
        <div class="list">
          <input placeholder="filter style or group" (input)="filter.set($any($event.target).value)">
          <div class="stylelist">
            @for (c of shown(); track c.style) {
              <div class="item" [class.on]="store.cur() === c.style" (click)="open(c.style)">
                <span>{{ c.style }} <small>{{ c.group || '' }}</small></span>
                <small [class.ok]="c.has_po" [class.warn]="!c.has_po">{{ c.has_po ? 'PO' : 'no PO' }} {{ c.has_fc ? '· FC' : '' }}</small>
              </div>
            }
          </div>
        </div>
        <div class="detail">
          @if (store.preview(); as d) {
            <h3 style="margin:0 0 8px">{{ d.block.style_label || d.style }} <small class="hint">{{ d.block.group_name || '' }} · {{ d.block.merchant || '' }}</small></h3>
            <div class="scroll">
              <table>
                <tr><th></th>@for (w of d.weeks; track w) { <th class="n">{{ w.slice(8) }}-{{ w.slice(5, 7) }}</th> }</tr>
                <tr><th>PO received</th>@for (v of d.po; track $index) { <td class="n" [class.neg]="v < 0">{{ f(v) }}</td> }</tr>
                <tr><th>FC</th>@for (v of d.fc; track $index) { <td class="n" [class.neg]="v < 0">{{ f(v) }}</td> }</tr>
              </table>
            </div>
            <p class="hint">Selection Qty: <b>{{ d.selection == null ? '-' : f(d.selection) }}</b> · PCD: <b>{{ d.block.pcd || '-' }}</b> ·
              Sel GAP: <b [class.neg]="d.sel_gap < 0">{{ f(d.sel_gap) }}</b> (all PO + all FC − Selection Qty)</p>
            <p class="hint">Month columns (PO before the first week): {{ months() }} · unit {{ d.unit || '?' }}</p>
            <p class="hint">PO after the last week: {{ after() }}</p>
          } @else {
            <p class="hint">Select a style.</p>
          }
        </div>
      </div>
    </div>
  `,
})
export class StylesTab {
  store = inject(Store);
  filter = signal('');
  f = fmt;
  cov = computed(() => this.store.status()?.coverage ?? []);
  shown = computed(() => {
    const f = this.filter().toLowerCase();
    return this.cov().filter((c) => (c.style + ' ' + c.group + ' ' + c.label).toLowerCase().includes(f));
  });
  months = computed(() => {
    const d = this.store.preview();
    if (!d) return '';
    return d.pre.map((v, i) => (v ? d.pre_labels[i] + ' ' + fmt(v) : '')).filter(Boolean).join(' · ') || 'none';
  });
  after = computed(() => {
    const d = this.store.preview();
    if (!d) return '';
    return d.over.map((v, i) => (v ? d.over_labels[i] + ' ' + fmt(v) : '')).filter(Boolean).join(' · ') || 'none';
  });
  open(style: string) { void this.store.openStyle(style); }
}
