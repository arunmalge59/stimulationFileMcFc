import { Component, inject } from '@angular/core';
import { Store, fmt } from '../store';

@Component({
  selector: 'app-files-tab',
  templateUrl: './files-tab.html',
})
export class FilesTab {
  store = inject(Store);
  get ig() { return this.store.status()?.ignored; }
  list(styles: { style: string; qty: number }[]) { return styles.map((x) => x.style + ' (' + fmt(x.qty) + ')').join(', '); }
}
