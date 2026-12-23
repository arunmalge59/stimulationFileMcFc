import { Component, inject, signal } from '@angular/core';
import { Store } from '../store';
import { UploadEntry, UploadRow } from '../models';

@Component({
  selector: 'app-upload-tab',
  template: `
    <div class="upload-layout">
      <div class="card upload-entry">
        <h2>Upload files</h2>
        <p class="hint">Upload the <b>Line plan (WEEKLYPLAN)</b>, the <b>Forecast</b> file and the <b>4–5 MC files</b> (and OE / Extraction files if you have them).
          Also upload the <b>Selection Qty / PCD</b> file (headers UNIT, FG IMAN CODE, FINAL SELECTION QTY, PCD). The system finds out what each file is. Nothing is saved: if you refresh this page, everything is cleared (only the Merchants table is kept).</p>
        <div class="drop" [class.over]="over()" (click)="onClick($event, file)" (dragover)="onOver($event)" (dragleave)="over.set(false)" (drop)="onDrop($event, fc)">
          <b>Add another file</b><span>Drop .xlsx files here or click to choose</span>
          <input #file type="file" multiple accept=".xlsx,.xlsm" hidden (change)="pick(file, fc)">
        </div>
        <div class="row">
          <label>Forecast tab to use
            <input #fc type="number" min="1" max="53" placeholder="e.g. 45" style="width:110px">
          </label>
          <span class="hint"><b>Required for the Forecast file.</b> Type the week number (e.g. 45) to use tab <b>Week 45</b>. Later tabs are not used.</span>
        </div>
      </div>
      <div class="card upload-current">
        <h2>Currently uploaded files</h2>
        @if (!store.entries().length) {
          <p class="hint">No files uploaded yet.</p>
        } @else {
          <div class="upload-table-wrap">
            <table>
              <thead><tr><th>File</th><th>Status</th><th>Details</th><th></th></tr></thead>
              <tbody>
                @for (e of store.entries(); track e.id) {
                  <tr>
                    <td>{{ e.name }}</td>
                    <td class="upload-state" [class.reading]="e.pending" [class.error]="!e.pending && e.error" [class.success]="!e.pending && !e.error">
                      {{ e.pending ? 'Reading...' : e.error ? 'Error' : 'OK' }}
                    </td>
                    <td>
                      @if (e.error) { <span class="upload-error">{{ e.error }}</span> } @else { {{ details(e) }} }
                    </td>
                    <td><button class="btn ghost" (click)="store.removeUpload(e)">Remove</button></td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }
      </div>
      <div class="card upload-messages">
        <h2>File Processing Details</h2>
        @if (!store.status()?.uploads?.length) {
          <p class="hint">Upload files to see how their detected worksheets and headers are used.</p>
        } @else {
          @for (u of store.status()?.uploads ?? []; track u.id) {
            <div class="res">
              <h3>{{ fileType(u) }} File</h3>
              <p><b>File Name:</b> {{ originalName(u) }}</p>
              <p><b>Detected Type:</b> {{ fileType(u) }}</p>
              <p><b>Worksheet:</b> {{ u.detail.sheet || 'Not available' }}</p>
              <h4>Headers Used</h4>
              <table>
                <thead><tr><th>Excel Header</th><th>Business Purpose</th></tr></thead>
                <tbody>
                  @for (h of headerRows(u); track h.header) {
                    <tr><td>{{ h.header }}</td><td>{{ h.purpose }}</td></tr>
                  }
                </tbody>
              </table>
              @if (u.kind === 'plan') {
                <div class="res">
                  <b>Weekly Planning Period</b>
                  <p>{{ periodRange(u) }}</p>
                  <p class="hint">{{ weeklyCount(u) }} weekly columns · First week to last week</p>
                </div>
              }
              @if (u.kind === 'forecast') {
                <div class="res">
                  <b>Available Forecast Period</b>
                  <p>{{ forecastRange(u) }}</p>
                  <p class="hint">First available week to last available week</p>
                  <p><b>Selected FC Week:</b> {{ selectedFcWeek(u) }}</p>
                </div>
              }
              <p><b>How This File Is Used:</b> {{ filePurpose(u) }}</p>
            </div>
          }
          @if (hasPo() || hasForecast()) {
            <div class="res">
              <h3>Allocation Methods</h3>
              @if (hasPo()) {
                <p><b>PO:</b> Before Line Plan – Month-wise; During Line Plan – Week-wise; After Line Plan – Month-wise.</p>
              }
              @if (hasForecast()) {
                <p><b>FC:</b> Always week-wise, including after Line Plan.</p>
              }
            </div>
          }
        }
      </div>
      <div class="card upload-steps">
        <h2>Every week</h2>
        <ol class="steps">
          <li>Upload the <b>Line plan (WEEKLYPLAN)</b>. <b>Only the styles found in it are used.</b> Styles that are only in the Forecast or MC files are ignored (see <i>Loaded files</i> for the list).</li>
          <li>Upload the <b>Forecast file</b> (type the tab number above, e.g. 45) and the <b>MC files</b>. A newer file of the same brand group replaces the older one.</li>
          <li>Upload the <b>Selection Qty / PCD</b> file. It aggregates Selection Qty and Stock style-wise across units, using the existing PCD distinct-date rule. Check the file details above and the numbers in <b>Styles</b>. Keep the <b>Merchants</b> table up to date.</li>
          <li>Open <b>Download</b>. PO received and FC are filled, plus Selection Qty, PCD and Sel GAP (Cumulative row). The weekly columns follow the dates of the Line plan. Everything else stays empty for the team.</li>
        </ol>
      </div>
    </div>
  `,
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
