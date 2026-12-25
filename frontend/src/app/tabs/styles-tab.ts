import { Component, computed, inject, signal } from '@angular/core';
import { Store, fmt } from '../store';

@Component({
  selector: 'app-styles-tab',
  templateUrl: './styles-tab.html',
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
