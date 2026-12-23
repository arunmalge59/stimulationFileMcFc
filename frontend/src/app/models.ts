export interface UploadRow {
  id: number;
  kind: string;
  format: string;
  filename: string;
  uploaded_at: string;
  n_rows: number;
  detail: UploadDetail;
}

export interface UploadDetail {
  original_filename?: string;
  sheet?: string;
  header_row?: number;
  headers_used?: {
    style?: string;
    date?: string;
    dates?: string[];
    qty?: string;
    unit?: string;
    key_figures?: string;
    week_columns?: string[];
    group?: string;
    row_name?: string;
    order_description?: string;
    customer?: string;
    production_start?: string;
    status?: string;
    pcd?: string;
    stock?: string;
  };
  [key: string]: unknown;
}

export interface Coverage {
  style: string;
  label: string;
  group: string;
  has_po: boolean;
  has_fc: boolean;
  po_total: number;
  fc_total: number;
  selection_qty: number | null;
  pcd: string | null;
  stock: number | null;
  production: number | null;
}

export interface IgnoredFile {
  file: string;
  format?: string;
  count: number;
  styles: { style: string; qty: number }[];
}

export interface Status {
  uploads: UploadRow[];
  settings: Record<string, unknown>;
  first_week: string | null;
  last_week: string | null;
  fc_week: number | null;
  pre_mode: string;
  n_weeks: number;
  coverage: Coverage[];
  warnings: string[];
  ignored: { forecast: IgnoredFile | null; mc: IgnoredFile[] };
  multiple_units: { style: string; units: string[] }[];
}

export interface UploadResult {
  filename: string;
  error?: string;
  upload_id?: number;
  kind?: string;
  format?: string;
  rows?: number;
  plan_rows?: number;
  styles?: number;
  fc_week?: number;
  old_rows_replaced?: number;
  conflicts?: number;
}

/** one line of the "Currently uploaded files" table */
export interface UploadEntry {
  id: number;
  name: string;
  fcWeek: string;
  pending: boolean;
  error?: string;
  uploadId?: number;
  result?: UploadResult;
}

export interface BlockPreview {
  style: string;
  unit: string | null;
  weeks: string[];
  po: number[];
  fc: number[];
  pre: (number | null)[];
  pre_labels: string[];
  over: number[];
  over_labels: (string | null)[];
  selection: number | null;
  pcd: string | null;
  sel_gap: number;
  block: {
    style: string; style_label: string; group_name: string; merchant: string | null;
    selection_qty: number | null; pcd: string | null;
  };
}

export interface Merchant {
  style: string;
  merchant: string;
}
