import { Component, inject, signal } from '@angular/core';
import { Store } from '../store';
import { UploadEntry, UploadRow } from '../models';

@Component({
  selector: 'app-upload-tab',
  templateUrl: './upload-tab.html',
})
export class UploadTab {
  store = inject(Store);
  over = signal(false);

  onClick(ev: Event, file: HTMLInputElement) {
    if (ev.target !== file) file.click();
  }
  onOver(ev: DragEvent) { ev.preventDefault(); this.over.set(true); }
  onDrop(ev: DragEvent, fc: HTMLInputElement) {
    ev.preventDefault();
    this.over.set(false);
    this.store.send(Array.from(ev.dataTransfer?.files ?? []), fc.value);
  }
  pick(file: HTMLInputElement, fc: HTMLInputElement) {
    this.store.send(Array.from(file.files ?? []), fc.value);
    file.value = '';
  }

  originalName(u: UploadRow): string {
    return u.detail.original_filename || u.filename;
  }

  fileType(u: UploadRow): string {
    const types: Record<string, string> = {
      po: 'PO / MC',
      oe: 'OE / Extraction',
      forecast: 'Forecast / FC',
      plan: 'Line Plan',
      selection: 'Selection Qty / PCD',
    };
    return types[u.kind] || u.format;
  }

  headerRows(u: UploadRow): { header: string; purpose: string }[] {
    const h = u.detail.headers_used;
    if (!h) return [];
    const rows: { header: string; purpose: string }[] = [];
    const add = (header: string | undefined, purpose: string) => {
      if (header) rows.push({ header, purpose });
    };
    if (u.kind === 'po') {
      add(h.style, 'Identifies the style.');
      add(h.qty, 'Provides the PO quantity.');
      add(h.date, 'Provides the Factory EHD date.');
      add(h.unit, 'Identifies the factory unit.');
    } else if (u.kind === 'oe') {
      add(h.style, 'Identifies the style.');
      add(h.qty, 'Provides the new-order quantity.');
      add(h.dates?.join(', '), 'Provides the handover date.');
      add(h.status, 'Filters refused extraction rows.');
    } else if (u.kind === 'forecast') {
      add(h.style, 'Identifies the style.');
      add(h.key_figures, 'Filters the planned DO (EHD) rows.');
      add('Weekly Forecast Columns', 'Provides the weekly Forecast quantities.');
    } else if (u.kind === 'plan') {
      add(h.group, 'Identifies the planning group.');
      add(h.row_name, 'Identifies the planning row.');
      add(h.order_description, 'Contains the style or order description.');
      add(h.customer, 'Provides customer information.');
      add(h.production_start, 'Provides the production start date.');
      add('Weekly planning dates', 'Defines the weekly planning quantities.');
    } else if (u.kind === 'selection') {
      add(h.unit, 'Provides factory unit information when available.');
      add(h.style, 'Identifies the style.');
      add(h.qty, 'Provides the final Selection Qty.');
      add(h.pcd, 'Provides the PCD date.');
      add(h.stock, 'Provides the stock quantity.');
    }
    return rows;
  }

  filePurpose(u: UploadRow): string {
    const purposes: Record<string, string> = {
      po: 'The system reads PO quantities and Factory EHD dates to populate PO Received rows.',
      oe: 'The system reads new-order quantities and handover dates as OE / Extraction PO information.',
      forecast: 'The system reads the selected Forecast week quantities to populate FC week-wise rows.',
      plan: 'The system uses the style and weekly planning structure to generate the Stimulation File.',
      selection: 'The system aggregates Selection Qty and Stock style-wise across units and applies the existing PCD distinct-date rule.',
    };
    return purposes[u.kind] || 'The system uses this file in the existing processing flow.';
  }

  hasPo(): boolean {
    return !!this.store.status()?.uploads.some((u) => u.kind === 'po');
  }

  hasForecast(): boolean {
    return !!this.store.status()?.uploads.some((u) => u.kind === 'forecast');
  }

  periodRange(u: UploadRow): string {
    const weeks = u.detail.headers_used?.week_columns ?? [];
    if (!weeks.length) return 'Not available';
    return `${this.displayDate(weeks[0])} – ${this.displayDate(weeks[weeks.length - 1])}`;
  }

  weeklyCount(u: UploadRow): number {
    return u.detail.headers_used?.week_columns?.length ?? 0;
  }

  forecastRange(u: UploadRow): string {
    const weeks = u.detail.headers_used?.week_columns ?? [];
    if (!weeks.length) return 'Not available';
    return `${weeks[0]} – ${weeks[weeks.length - 1]}`;
  }

  selectedFcWeek(u: UploadRow): string {
    const selected = u.detail['fc_week'];
    if (selected === undefined || selected === null) return 'Not available';
    const match = (u.detail.headers_used?.week_columns ?? [])
      .find((week) => week.split('.')[0] === String(selected));
    return match || String(selected);
  }

  private displayDate(value: string): string {
    const date = new Date(`${value}T00:00:00Z`);
    if (Number.isNaN(date.getTime())) return value;
    return date.toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    }).replaceAll(' ', '-');
  }

  details(e: UploadEntry): string {
    const r = e.result;
    if (!r) return '';
    return [
      r.format,
      r.rows != null ? r.rows + ' order rows' : '',
      r.plan_rows != null ? r.plan_rows + ' plan rows' : '',
      r.styles != null ? r.styles + ' styles' : '',
      r.fc_week ? 'forecast week ' + r.fc_week : '',
      r.old_rows_replaced ? r.old_rows_replaced + ' older rows replaced' : '',
      r.conflicts ? r.conflicts + ' style/unit also in an older MC file - see Download messages' : '',
    ].filter(Boolean).join(' · ');
  }
}
