import { Component, inject, signal } from '@angular/core';
import { Store } from '../store';
import { UploadEntry } from '../models';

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
        <h2>Messages</h2>
        @if (store.status()?.multiple_units?.length) {
          <div class="warnbox">
            <b>Multiple Units Found</b>
            <p>The following styles are available in multiple units. Please check these styles and handle them manually while reviewing the Stimulation File.</p>
            <table>
              <thead><tr><th>Style</th><th>Units</th></tr></thead>
              <tbody>
                @for (m of store.status()?.multiple_units ?? []; track m.style) {
                  <tr><td>{{ m.style }}</td><td>{{ units(m.units) }}</td></tr>
                }
              </tbody>
            </table>
            <p><b>Total Multiple-Unit Styles: {{ store.status()?.multiple_units?.length }}</b></p>
          </div>
        }
        @for (w of store.status()?.warnings ?? []; track $index) { <div class="warnbox">{{ w }}</div> }
      </div>
      <div class="card upload-steps">
        <h2>Every week</h2>
        <ol class="steps">
          <li>Upload the <b>Line plan (WEEKLYPLAN)</b>. <b>Only the styles found in it are used.</b> Styles that are only in the Forecast or MC files are ignored (see <i>Loaded files</i> for the list).</li>
          <li>Upload the <b>Forecast file</b> (type the tab number above, e.g. 45) and the <b>MC files</b>. A newer file of the same brand group replaces the older one.</li>
          <li>Upload the <b>Selection Qty / PCD</b> file. It matches on Unit + Style. Check the messages above and the numbers in <b>Styles</b>. Keep the <b>Merchants</b> table up to date.</li>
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

  units(values: string[]): string {
    return values.map((u) => `Unit ${u}`).join(', ');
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
      r.conflicts ? r.conflicts + ' style/unit also in an older MC file - see messages' : '',
    ].filter(Boolean).join(' · ');
  }
}
