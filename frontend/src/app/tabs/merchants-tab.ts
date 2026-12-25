import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { ApiService, errorText } from '../api.service';
import { Merchant } from '../models';
import { Store } from '../store';

@Component({
  selector: 'app-merchants-tab',
  templateUrl: './merchants-tab.html',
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
