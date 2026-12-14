import { Component, inject } from '@angular/core';
import { Store, fmt } from '../store';

@Component({
  selector: 'app-files-tab',
  template: `
    <div class="card">
      <h2>Loaded files</h2>
      @if (store.status()?.uploads?.length) {
        <table>
          <tr><th>Type</th><th>Detected as</th><th>File</th><th class="n">Rows</th><th>Uploaded</th><th></th></tr>
          @for (u of store.status()!.uploads; track u.id) {
            <tr>
              <td>{{ u.kind }}</td><td>{{ u.format }}</td><td>{{ u.filename }}</td><td class="n">{{ u.n_rows }}</td><td>{{ u.uploaded_at }}</td>
              <td><button class="btn ghost" (click)="store.removeLoaded(u.id)">Remove</button></td>
            </tr>
          }
        </table>
      } @else {
        <p class="hint">Nothing uploaded yet.</p>
      }
    </div>
    <div class="card">
      <h2>Ignored styles <small class="hint">(in the file, but not in the Line plan)</small></h2>
      @if (!ig || (!ig.forecast && !ig.mc.length)) {
        <p class="hint">Upload the Line plan and the Forecast / MC files to see this list.</p>
      } @else {
        @if (ig.forecast; as f) {
          <h3 style="margin:10px 0 4px">Forecast - {{ f.file }}: <b>{{ f.count }}</b> ignored</h3>
          @if (f.count) { <p class="hint">{{ list(f.styles) }}</p> } @else { <p class="hint">None - every style in this file is in the Line plan.</p> }
        }
        @for (o of ig.mc; track $index) {
          <h3 style="margin:10px 0 4px">MC - {{ o.file }}: <b>{{ o.count }}</b> ignored</h3>
          @if (o.count) { <p class="hint">{{ list(o.styles) }}</p> } @else { <p class="hint">None - every style in this file is in the Line plan.</p> }
        }
        <p class="hint">Number in brackets = total quantity of that style in the file.</p>
      }
    </div>
  `,
})
export class FilesTab {
  store = inject(Store);
  get ig() { return this.store.status()?.ignored; }
  list(styles: { style: string; qty: number }[]) { return styles.map((x) => x.style + ' (' + fmt(x.qty) + ')').join(', '); }
}
