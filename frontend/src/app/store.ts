import { Injectable, inject, signal } from '@angular/core';
import { ApiService, errorText } from './api.service';
import { BlockPreview, Status, UploadEntry } from './models';

export const fmt = (v: number | null | undefined): string =>
  v == null ? '' : Math.round(v).toLocaleString('en-IN');

/** Shared state of the page (what app.js kept in global variables). */
@Injectable({ providedIn: 'root' })
export class Store {
  private api = inject(ApiService);

  readonly status = signal<Status | null>(null);
  readonly entries = signal<UploadEntry[]>([]);
  readonly cur = signal<string | null>(null);
  readonly preview = signal<BlockPreview | null>(null);
  readonly incOe = signal(true);

  private nextEntry = 1;
  private queue: Promise<void> = Promise.resolve();
  private removed = new Set<number>();

  /** every page load starts clean (nothing is kept except the merchant master) */
  async init() {
    try { await this.api.reset(); } catch (e) { /* ignore */ }
    await this.refresh();
  }

  async refresh() {
    const s = await this.api.status();
    this.status.set(s);
    const active = new Set(s.uploads.map((u) => u.id));
    this.entries.update((list) => list.filter((e) => !e.uploadId || active.has(e.uploadId)));
    this.incOe.set(!!s.settings['include_oe']);
  }

  // ---------- upload
  send(files: File[], fcWeek: string) {
    const entries: UploadEntry[] = files.map((f) => ({ id: this.nextEntry++, name: f.name, fcWeek, pending: true }));
    this.entries.update((list) => [...list, ...entries]);
    const run = () => this.processUploads(files, entries);
    this.queue = this.queue.then(run, run);
  }

  private patch(id: number, p: Partial<UploadEntry>) {
    this.entries.update((list) => list.map((e) => (e.id === id ? { ...e, ...p } : e)));
  }

  private isForecastFile(name: string) {
    return name.toLowerCase().includes('forecast');
  }

  private async processUploads(files: File[], entries: UploadEntry[]) {
    for (let i = 0; i < entries.length; i++) {
      const f = files[i];
      const entry = entries[i];
      const forecast = this.isForecastFile(f.name);
      const fcWeek = entry.fcWeek.trim();
      if (forecast && !fcWeek) {
        alert('FC Week Required\n\nPlease enter the FC tab week and upload the FC file.');
        this.patch(entry.id, { pending: false, error: 'FC Week Required' });
        continue;
      }
      if (forecast) {
        alert(`Reading FC File\n\nYour FC file is being read for Week ${fcWeek}. Please wait...`);
      }
      try {
        const j = await this.api.upload(f, fcWeek);
        const r = j.results[0];
        if (r.error) {
          this.patch(entry.id, { pending: false, error: r.error });
        } else {
          this.patch(entry.id, { pending: false, uploadId: r.upload_id, result: r });
          if (this.removed.has(entry.id) && r.upload_id) {
            try { await this.api.deleteUpload(r.upload_id); } catch (e) { alert(errorText(e)); }
          }
        }
      } catch (e) {
        this.patch(entry.id, { pending: false, error: errorText(e) });
      }
    }
    try { await this.refresh(); } catch (e) { alert(errorText(e)); }
  }

  async removeUpload(entry: UploadEntry) {
    this.removed.add(entry.id);
    this.entries.update((list) => list.filter((e) => e.id !== entry.id));
    if (!entry.pending && entry.uploadId) {
      try { await this.api.deleteUpload(entry.uploadId); } catch (e) { alert(errorText(e)); }
      await this.refresh();
    }
  }

  async removeLoaded(id: number) {
    if (confirm('Remove this upload?')) {
      await this.api.deleteUpload(id);
      await this.refresh();
    }
  }

  async resetAll() {
    if (!confirm('Delete ALL stored data?')) return;
    await this.api.reset();
    this.cur.set(null);
    this.preview.set(null);
    await this.refresh();
  }

  async setIncludeOe(on: boolean) {
    this.incOe.set(on);
    await this.api.saveSettings({ include_oe: on ? 1 : 0 });
    if (this.cur()) await this.openStyle(this.cur()!);
  }

  // ---------- styles
  async openStyle(style: string) {
    this.cur.set(style);
    this.preview.set(await this.api.block(style, this.incOe()));
  }
}
