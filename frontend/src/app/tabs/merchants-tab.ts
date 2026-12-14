import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { ApiService, errorText } from '../api.service';
import { Merchant } from '../models';
import { Store } from '../store';

@Component({
  selector: 'app-merchants-tab',
  template: `
    <div class="card">
      <h2>Merchant master data <span class="pill">{{ rows().length }}</span></h2>
      <p class="hint">Style number → merchant name. This is the only data that is saved. The Download uses this table for the Merchant column.
        Add a new style here, edit a name, or delete a row.</p>
      <form class="row" (submit)="add($event, f)" #f>
        <input name="style" placeholder="Style e.g. 306447" required>
        <input name="merchant" placeholder="Merchant e.g. Adith/Vinesh" required style="flex:1">
        <button class="btn">Add / Update</button>
      </form>
      <input placeholder="filter" (input)="filter.set($any($event.target).value)">
      <table>
        <tr><th>Style</th><th>Merchant</th><th>In line plan</th><th></th></tr>
        @for (r of shown(); track r.style) {
          <tr>
            <td>{{ r.style }}</td>
            <td><input [value]="r.merchant" (change)="save(r.style, $any($event.target).value)"></td>
            <td>{{ used().has(r.style) ? 'yes' : '' }}</td>
            <td><button class="btn ghost" (click)="del(r.style)">Delete</button></td>
          </tr>
        }
      </table>
    </div>
  `,
})
export class MerchantsTab {
  private api = inject(ApiService);
  private store = inject(Store);
  active = input(false);
  rows = signal<Merchant[]>([]);
  filter = signal('');
  shown = computed(() => {
    const f = this.filter().toLowerCase();
    return this.rows().filter((r) => (r.style + ' ' + r.merchant).toLowerCase().includes(f));
  });
  used = computed(() => new Set((this.store.status()?.coverage ?? []).map((c) => c.style)));

  constructor() {
    effect(() => { if (this.active()) void this.load(); });
  }

  async load() { this.rows.set(await this.api.merchants()); }

  async add(ev: Event, form: HTMLFormElement) {
    ev.preventDefault();
    const fd = new FormData(form);
    try {
      await this.api.saveMerchant(String(fd.get('style') ?? ''), String(fd.get('merchant') ?? ''));
      form.reset();
      await this.load();
      await this.store.refresh();
    } catch (e) { alert(errorText(e)); }
  }

  async save(style: string, merchant: string) {
    try { await this.api.saveMerchant(style, merchant); } catch (e) { alert(errorText(e)); }
    await this.store.refresh();
  }

  async del(style: string) {
    if (!confirm('Delete merchant of style ' + style + '?')) return;
    await this.api.deleteMerchant(style);
    await this.load();
    await this.store.refresh();
  }
}
