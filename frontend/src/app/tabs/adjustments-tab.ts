import { Component, effect, inject, input, signal } from '@angular/core';
import { ApiService, errorText } from '../api.service';
import { Adjustment } from '../models';
import { fmt } from '../store';

@Component({
  selector: 'app-adjustments-tab',
  template: `
    <div class="card">
      <h2>Manual adjustments to PO received</h2>
      <p class="hint">Use this when someone changes a quantity or date by hand. Enter the style, any date of the week and the
        quantity to add (use a minus sign to remove). The date is turned into its Monday.</p>
      <form class="row" (submit)="add($event, f)" #f>
        <input name="style" placeholder="Style e.g. 306447" required>
        <input name="date" type="date" required>
        <input name="delta" type="number" step="any" placeholder="+/- qty" required>
        <input name="note" placeholder="Note (optional)" style="flex:1">
        <button class="btn">Add</button>
      </form>
      @if (rows().length) {
        <table>
          <tr><th>Style</th><th>Week (Monday)</th><th class="n">Qty</th><th>Note</th><th>Added</th><th></th></tr>
          @for (r of rows(); track r.id) {
            <tr>
              <td>{{ r.style }}</td><td>{{ r.monday }}</td><td class="n" [class.neg]="r.delta < 0">{{ fmt(r.delta) }}</td>
              <td>{{ r.note }}</td><td>{{ r.created_at }}</td>
              <td><button class="btn ghost" (click)="del(r.id)">Delete</button></td>
            </tr>
          }
        </table>
      } @else {
        <p class="hint">No adjustments.</p>
      }
    </div>
  `,
})
export class AdjustmentsTab {
  private api = inject(ApiService);
  active = input(false);
  rows = signal<Adjustment[]>([]);
  fmt = fmt;

  constructor() {
    effect(() => { if (this.active()) void this.load(); });
  }

  async load() { this.rows.set(await this.api.adjustments()); }

  async add(ev: Event, form: HTMLFormElement) {
    ev.preventDefault();
    const fd = new FormData(form);
    try {
      await this.api.addAdjustment({
        style: String(fd.get('style') ?? ''), date: String(fd.get('date') ?? ''),
        delta: String(fd.get('delta') ?? ''), note: String(fd.get('note') ?? ''),
      });
      form.reset();
      await this.load();
    } catch (e) { alert(errorText(e)); }
  }

  async del(id: number) {
    await this.api.deleteAdjustment(id);
    await this.load();
  }
}
