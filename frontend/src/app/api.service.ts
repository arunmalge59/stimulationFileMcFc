import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { Adjustment, BlockPreview, Merchant, Status, UploadResult } from './models';

/** Same message the old page showed: the backend answers {error: "..."} */
export function errorText(e: unknown): string {
  if (e instanceof HttpErrorResponse) {
    const body = e.error as { error?: string } | null;
    return (body && body.error) || e.statusText || 'Request failed';
  }
  return e instanceof Error ? e.message : String(e);
}


@Injectable({ providedIn: 'root' })
export class ApiService {
  private http = inject(HttpClient);

  status() { return firstValueFrom(this.http.get<Status>('/api/status')); }
  reset() { return firstValueFrom(this.http.post('/api/reset', {})); }

  upload(file: File, fcWeek: string) {
    const fd = new FormData();
    fd.append('file', file);
    if (fcWeek) fd.append('fc_week', fcWeek);
    return firstValueFrom(this.http.post<{ results: UploadResult[] }>('/api/upload', fd));
  }
  deleteUpload(id: number) { return firstValueFrom(this.http.delete('/api/uploads/' + id)); }
  saveSettings(body: Record<string, unknown>) { return firstValueFrom(this.http.post('/api/settings', body)); }
  block(style: string, includeOe: boolean) {
    return firstValueFrom(this.http.get<BlockPreview>(`/api/blocks/${style}?include_oe=${includeOe ? 1 : 0}`));
  }

  adjustments() { return firstValueFrom(this.http.get<Adjustment[]>('/api/adjustments')); }
  addAdjustment(body: { style: string; date: string; delta: string; note: string }) {
    return firstValueFrom(this.http.post('/api/adjustments', body));
  }
  deleteAdjustment(id: number) { return firstValueFrom(this.http.delete('/api/adjustments/' + id)); }

  merchants() { return firstValueFrom(this.http.get<Merchant[]>('/api/merchants')); }
  saveMerchant(style: string, merchant: string) { return firstValueFrom(this.http.post('/api/merchants', { style, merchant })); }
  deleteMerchant(style: string) { return firstValueFrom(this.http.delete('/api/merchants/' + style)); }
}
