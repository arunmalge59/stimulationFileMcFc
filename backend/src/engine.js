'use strict';
/**
 * Business logic: turns uploaded data into the numbers of every style block.
 * (port of stim/engine.py - same rules, same order of operations)
 *
 * This module mirrors, one to one, the Excel formulas that generator.js writes, so the web preview
 * and the downloaded workbook always agree.
 */
const { getSettings, getMerchants } = require('./db');
const {
  addDays, mondayOf, todayIso, addMonths, ymOf, normStyle, unitOf, MONTHS, pyInt, pyRound, cmpStr,
} = require('./util');

const d2s = (d) => (d || null);

/** key helper: unit may be null (the MC file has no UNIT column) */
const uk = (u) => (u === null || u === undefined ? '' : String(u));
const ck = (unit, style) => `${uk(unit)}\u0001${style}`;

const monthLabel = (ym) => { const [y, m] = ym.split('-').map(Number); return MONTHS[m - 1]; };

class Model {
  /** Use `await Model.create(db, includeOe, preMode)` */
  static async create(db, includeOe = null, preMode = null) {
    const m = new Model();
    m.db = db;
    m.s = await getSettings(db);
    if (includeOe !== null && includeOe !== undefined) m.s.include_oe = includeOe ? 1 : 0;
    if (preMode) m.s.pre_mode = preMode;
    m.n = pyInt(m.s.n_weeks);
    m.lag = pyInt(m.s.lag_weeks);
    m.n_over = pyInt(m.s.overflow_months);
    m.fc_week = null;
    m.plan_n = null;
    m.w0 = await m._start();
    if (m.plan_n) m.n = m.plan_n; // weekly columns = weeks of the line plan
    m.weeks = Array.from({ length: m.n }, (_, i) => addDays(m.w0, 7 * i));
    m.last = m.weeks[m.weeks.length - 1];
    m.over_months = Array.from({ length: m.n_over }, (_, i) => addMonths(addDays(m.last, 7), i));
    m.month_start = m.w0.slice(0, 8) + '01';
    await m._load();
    m._configureFcExtra();
    return m;
  }

  // ---- inputs
  async _start() {
    if (this.s.start_monday) return String(this.s.start_monday);
    let r = await this.db.one("SELECT detail FROM uploads WHERE kind='plan' ORDER BY id DESC LIMIT 1");
    if (r) { // the first weekly column is the first date of the line plan
      const det = JSON.parse(r.detail);
      if (det.first_week) {
        this.plan_n = det.n_weeks;
        return det.first_week;
      }
    }
    r = await this.db.one("SELECT detail FROM uploads WHERE kind='forecast' ORDER BY id DESC LIMIT 1");
    if (r) {
      const det = JSON.parse(r.detail);
      this.fc_week = det.fc_week;
      return addDays(det.first_monday, 7 * pyInt(this.s.start_offset_weeks));
    }
    return mondayOf(todayIso());
  }

  async _load() {
    const c = this.db;
    let r = await c.one("SELECT detail FROM uploads WHERE kind='forecast' ORDER BY id DESC LIMIT 1");
    if (r) {
      this.forecast_detail = JSON.parse(r.detail);
      this.fc_week = this.forecast_detail.fc_week;
    }
    const kinds = this.s.include_oe ? ['po', 'oe'] : ['po'];
    this.po = {};     // style -> {monday: qty}  (all units together; used for coverage only)
    this.po_u = {};   // style -> unit -> {monday: qty}
    this.pre_u = {};  // style -> unit -> {'YYYY-MM': qty}   PO dated before the first weekly column
    const w0s = d2s(this.w0);
    for (const x of await c.all(
      `SELECT p.style, p.unit, p.monday, SUM(p.qty) q FROM po_lines p JOIN uploads u ON u.id=p.upload_id
       WHERE u.kind IN (?) GROUP BY p.style, p.unit, p.monday`, [kinds])) {
      const st = (this.po[x.style] = this.po[x.style] || {});
      st[x.monday] = (st[x.monday] || 0) + x.q;
      const su = (this.po_u[x.style] = this.po_u[x.style] || {});
      (su[uk(x.unit)] = su[uk(x.unit)] || {})[x.monday] = x.q;
    }
    for (const x of await c.all(
      `SELECT p.style, p.unit, DATE_FORMAT(p.ehd, '%Y-%m') ym, SUM(p.qty) q FROM po_lines p JOIN uploads u ON u.id=p.upload_id
       WHERE u.kind IN (?) AND p.ehd < ? GROUP BY p.style, p.unit, ym`, [kinds, w0s])) {
      const su = (this.pre_u[x.style] = this.pre_u[x.style] || {});
      (su[uk(x.unit)] = su[uk(x.unit)] || {})[x.ym] = x.q;
    }
    this.po_conf = new Map(); // (unit, style) -> conflict info (same unit + style in two MC files)
    for (const x of await c.all('SELECT style, unit, old_file, new_file, old_qty, new_qty FROM po_conflicts')) {
      this.po_conf.set(ck(x.unit, x.style), { ...x });
    }
    this.adj = {};
    for (const x of await c.all('SELECT style, monday, SUM(delta) q FROM adjustments GROUP BY style, monday')) {
      (this.adj[x.style] = this.adj[x.style] || {})[x.monday] = x.q;
    }
    this.fc = {};
    for (const x of await c.all('SELECT style, monday, SUM(qty) q FROM fc_weekly GROUP BY style, monday')) {
      (this.fc[x.style] = this.fc[x.style] || {})[x.monday] = x.q;
    }
    this.prev = {};
    for (const x of await c.all('SELECT style, kind, monday, qty FROM prev_po')) {
      (this.prev[x.style] = this.prev[x.style] || []).push([x.kind, x.monday, x.qty]);
    }
    this.plan_qty = {};
    for (const x of await c.all('SELECT plan_row_id, monday, qty FROM plan_qty')) {
      (this.plan_qty[x.plan_row_id] = this.plan_qty[x.plan_row_id] || {})[x.monday] = x.qty;
    }
    this.plan_rows = (await c.all('SELECT * FROM plan_rows ORDER BY seq')).map((x) => ({ ...x }));
    this.blocks = (await c.all('SELECT * FROM plan_blocks ORDER BY seq')).map((x) => ({ ...x }));
    await this._loadSelection();
    const master = await getMerchants(); // merchant always comes from the master data
    for (const b of this.blocks) {
      b.plan_row_ids = JSON.parse(b.plan_row_ids || '[]');
      b.merchant = master[b.style] !== undefined ? master[b.style] : null;
    }
    for (const pr of this.plan_rows) {
      const st = (pr.order_desc && !pr.is_total) ? normStyle(pr.order_desc) : null;
      pr.merchant = st && master[st] !== undefined ? master[st] : null;
    }
    const pw = await c.one("SELECT setting_value FROM settings WHERE setting_key='prev_w0'");
    this.prev_w0 = pw ? JSON.parse(pw.setting_value) : null;
    let mode = this.s.pre_mode;
    if (mode !== 'blank' && mode !== 'mc') mode = 'blank';
    this.pre_mode = mode;
    const lab = await c.one("SELECT setting_value FROM settings WHERE setting_key='labels'");
    this.labels = lab ? JSON.parse(lab.setting_value) : null;
    this._buildPreMonths();
  }

  _configureFcExtra() {
    const raw = this.s.fc_extra_weeks;
    const rawText = raw === null || raw === undefined ? '' : String(raw).trim();
    const auto = rawText === '' || rawText === '0' || rawText.toLowerCase() === 'auto';
    if (!auto) {
      this.fc_extra = pyInt(raw);
    } else {
      const weeks = this.forecast_detail && this.forecast_detail.weeks;
      const parts = typeof weeks === 'string' ? weeks.split('..') : [];
      const lastFc = parts.length > 1 ? parts[parts.length - 1].trim() : '';
      const diff = lastFc ? (Date.parse(lastFc) - Date.parse(this.last)) / 86400000 : 0;
      this.fc_extra = lastFc && diff > 0 ? Math.round(diff / 7) : 0;
    }
    this.fc_extra_weeks = Array.from({ length: this.fc_extra }, (_, i) => addDays(this.last, 7 * (i + 1)));
  }

  /** Selection Qty / PCD per (unit, style): quantities of the same unit + style are summed, different units never. */
  async _loadSelection() {
    this.sel = new Map(); // key -> {unit, style, qty, has_qty, stock, has_stock, pcds:Set, n}
    for (const x of await this.db.all('SELECT unit, style, qty, pcd, stock FROM selection ORDER BY src_row, id')) {
      const k = ck(x.unit, x.style);
      let a = this.sel.get(k);
      if (!a) {
        a = { unit: x.unit, style: x.style, qty: 0.0, has_qty: false, stock: 0.0, has_stock: false,
          pcds: new Set(), n: 0 };
        this.sel.set(k, a);
      }
      a.n += 1;
      if (x.qty !== null && x.qty !== undefined) { a.qty += x.qty; a.has_qty = true; }
      if (x.stock !== null && x.stock !== undefined) { a.stock += x.stock; a.has_stock = true; }
      if (x.pcd) a.pcds.add(x.pcd);
    }
    this.has_selection = this.sel.size > 0;
  }

  // ---- helpers
  block_unit(b) {
    return unitOf(b.group_name);
  }

  /** [selection qty or null, pcd 'YYYY-MM-DD' or null, stock or null] for a block. */
  selection_of(b) {
    const a = this.sel.get(ck(this.block_unit(b), b.style));
    if (!a) return [null, null, null];
    const pcd = a.pcds.size === 1 ? [...a.pcds][0] : null;
    const stock = a.has_stock && a.stock !== 0 ? a.stock : null;
    return [a.has_qty ? a.qty : null, pcd, stock];
  }

  /** Everything the user must look at: missing matches, unit mismatches, styles in two units, PCD conflicts ... */
  selection_report() {
    const rep = { no_match: [], unit_mismatch: [], two_units: [], pcd_conflict: [], no_pcd: [], not_in_plan: [], no_qty: [] };
    if (!this.has_selection) return rep;
    const planUnits = {};
    for (const b of this.blocks) (planUnits[b.style] = planUnits[b.style] || new Set()).add(this.block_unit(b));
    for (const pr of this.plan_rows) { // a style may also have plan rows in other units
      if (pr.order_desc && !pr.is_total) {
        const st = normStyle(pr.order_desc);
        if (st) (planUnits[st] = planUnits[st] || new Set()).add(unitOf(pr.group_name));
      }
    }
    const byStyle = {}; // style -> {unit: entry}
    for (const a of this.sel.values()) (byStyle[a.style] = byStyle[a.style] || {})[a.unit] = a;
    const known = new Set(this.blocks.map((b) => b.style));
    const qtyMap = (o, skip) => Object.fromEntries(Object.entries(o).filter(([x]) => x !== skip).map(([x, v]) => [x, v.qty]));
    for (const b of this.blocks) {
      const st = b.style;
      const u = this.block_unit(b);
      const a = this.sel.get(ck(u, st));
      const others = Object.fromEntries(Object.entries(byStyle[st] || {}).filter(([x]) => x !== u));
      if (!a) {
        if (Object.keys(others).length) {
          rep.unit_mismatch.push({ style: st, plan_unit: u, sheet_units: qtyMap(others) });
        } else {
          rep.no_match.push({ style: st, unit: u });
        }
        continue;
      }
      if (Object.keys(others).length) {
        const all = {};
        for (const k of Object.keys(byStyle[st]).sort(cmpStr)) all[k] = byStyle[st][k].qty;
        rep.two_units.push({ style: st, block_unit: u, units: all });
      }
      if (a.pcds.size > 1) rep.pcd_conflict.push({ style: st, unit: u, dates: [...a.pcds].sort(cmpStr) });
      else if (!a.pcds.size) rep.no_pcd.push({ style: st, unit: u });
      if (!a.has_qty) rep.no_qty.push({ style: st, unit: u });
    }
    const keys = [...this.sel.values()].sort((x, y) => cmpStr(x.unit, y.unit) || cmpStr(x.style, y.style));
    for (const a of keys) if (!known.has(a.style)) rep.not_in_plan.push({ style: a.style, unit: a.unit });
    return rep;
  }

  /** MC units of a style that belong to a block of this unit (rows without a unit match every block). */
  _units_for(style, unit) {
    return Object.keys(this.po_u[style] || {}).filter((u) => unit === null || u === '' || u === unit);
  }

  po_total(style, unit = null) {
    let d = {};
    if (unit === null) {
      d = { ...(this.po[style] || {}) };
    } else {
      for (const u of this._units_for(style, unit)) {
        for (const [mon, q] of Object.entries(this.po_u[style][u])) d[mon] = (d[mon] || 0) + q;
      }
    }
    for (const [m, q] of Object.entries(this.adj[style] || {})) d[m] = (d[m] || 0) + q;
    return d;
  }

  header_labels() {
    return this.pre_labels;
  }

  /** {'YYYY-MM': qty} of the PO dated before the first weekly column, for this style + unit. */
  pre_of(style, unit) {
    const d = {};
    for (const u of this._units_for(style, unit)) {
      for (const [k, q] of Object.entries((this.pre_u[style] || {})[u] || {})) d[k] = (d[k] || 0) + q;
    }
    return d;
  }

  /**
   * Month columns before the weekly columns (Sep, Oct, Nov ...): the two months before the first weekly column
   * (as in the team's file) plus every earlier month that has PO quantity in any block.
   */
  _buildPreMonths() {
    const lastM = addMonths(this.w0, -1); // month of the day before the first weekly column
    const keys = new Set([ymOf(lastM), ymOf(addMonths(lastM, -1))]);
    if (this.pre_mode === 'mc') {
      for (const b of this.blocks) {
        for (const [k, q] of Object.entries(this.pre_of(b.style, this.block_unit(b)))) if (q) keys.add(k);
      }
    }
    this.pre_months = [...keys].sort(cmpStr);
    const years = new Set(this.pre_months.map((k) => k.slice(0, 4)));
    const w0y = this.w0.slice(0, 4);
    this.pre_labels = this.pre_months.map((k) => {
      const y = k.slice(0, 4);
      return monthLabel(k) + (years.size > 1 && y !== w0y ? `(${parseInt(y, 10)})` : '');
    });
    this.first_col = 12 + this.pre_months.length; // first weekly column (14 = N when there are only Oct, Nov)
  }

  compute(b) {
    const style = b.style;
    const unit = this.block_unit(b);
    const po = this.po_total(style, unit);
    const fc = this.fc[style] || {};
    // PO: weekly, Oct/Nov (before first week), month buckets (after last week)
    const weekly = this.weeks.map((w) => po[w] || 0.0);
    let L;
    let M;
    if (this.pre_mode === 'carry' && style in this.prev) {
      L = this.prev[style].filter(([k]) => k === 'L').reduce((a, [, , q]) => a + q, 0);
      M = this.prev[style].filter(([k]) => k === 'M').reduce((a, [, , q]) => a + q, 0);
      M += this.prev[style].filter(([k, m]) => k === 'week' && m < this.w0).reduce((a, [, , q]) => a + q, 0);
    } else if (this.pre_mode === 'blank') {
      L = 0.0; M = 0.0;
    } else {
      L = 0.0; M = 0.0; // "mc": calendar-month columns are in `pre` below
    }
    // Month columns: PO dated before the first weekly column, by calendar month of FTY EHD.
    // Blank (null) when there is no PO in that month, or when the same unit + style is in two MC files.
    let pre = this.pre_months.map(() => null);
    if (this.pre_mode === 'mc' && !this.po_conf.has(ck(unit, style))) {
      const by = this.pre_of(style, unit);
      pre = this.pre_months.map((k) => by[k] || null);
      L = pre.slice(0, -1).reduce((a, q) => a + (q || 0), 0); // earlier months / last month, as the G.TTL opening balance
      M = pre[pre.length - 1] || 0.0;
    }
    // After the last weekly column the original file keeps month buckets. A week belongs to the month
    // that holds its Thursday (majority of its days; matches 52 of 55 styles of the Week-45 file). Only months that
    // have quantity are listed, in order, one per column, and each column is labelled with its month, e.g. Sep(2027).
    const byMonth = {};
    for (const [m, q] of Object.entries(po)) {
      if (m > this.last) {
        const end = addDays(m, pyInt(this.s.month_rule_day));
        const k = ymOf(end);
        byMonth[k] = (byMonth[k] || 0.0) + q;
      }
    }
    const keys = Object.keys(byMonth).sort(cmpStr);
    const over = new Array(this.n_over).fill(0.0);
    const overLabels = new Array(this.n_over).fill(null);
    keys.forEach((k, i) => {
      const idx = Math.min(i, this.n_over - 1);
      over[idx] += byMonth[k];
      if (overLabels[idx] === null) overLabels[idx] = `${monthLabel(k)}(${parseInt(k.slice(0, 4), 10)})`;
    });
    const fcw = this.weeks.map((w) => fc[w] || 0.0);
    const fce = this.fc_extra_weeks.map((w) => fc[w] || 0.0);
    const tp = this.weeks.map((w) => b.plan_row_ids.reduce((a, rid) => a + ((this.plan_qty[rid] || {})[w] || 0.0), 0));
    const J = b.stock;
    const K = b.production;
    const cum = [];
    tp.forEach((t, i) => { cum.push(i === 0 ? t + (J || 0) + (K || 0) : cum[cum.length - 1] + t); });
    const hasPreL = !!L;
    const hasPreM = !!M;
    let base = 0.0;
    let ttlL = null;
    let ttlM = null;
    if (hasPreL) { ttlL = L; ttlM = L + M; base = ttlM; } else if (hasPreM) { ttlM = M; base = ttlM; }
    const ttl = [];
    for (let i = 0; i < this.n; i++) { base = base + fcw[i] + weekly[i]; ttl.push(base); }
    const diff = [];
    for (let i = 0; i < this.n; i++) {
      const j = i - this.lag;
      const ref = j >= 0 ? cum[j] : (K !== null && K !== undefined ? K : cum[0]);
      diff.push(ref - ttl[i]);
    }
    const diffM = (ttlM !== null && hasPreM && K !== null && K !== undefined) ? K - ttlM : null;
    const [sel, pcd, stock] = this.selection_of(b);
    const sum = (arr) => arr.reduce((a, x) => a + x, 0);
    const total = L + M + sum(weekly) + sum(over) + sum(fcw) + sum(fce);
    const gap = total - (sel || 0); // blank Selection Qty counts as 0 (same as the Excel formula)
    return {
      style, unit, pre, pre_labels: this.pre_labels, tp, cum, po: weekly, fc: fcw, fc_extra: fce, ttl, diff,
      L, M, over, over_labels: overLabels, ttlL, ttlM, diffM, sel_gap: gap, selection: sel, pcd, stock,
      total_po_fc: total,
      has_L: hasPreL, has_M: hasPreM,
    };
  }

  coverage() {
    const sumVals = (o) => Object.values(o || {}).reduce((a, x) => a + x, 0);
    return this.blocks.map((b) => {
      const s = b.style;
      const [selq, pcd] = this.selection_of(b);
      return {
        style: s, label: b.style_label, group: b.group_name,
        has_po: Object.keys(this.po[s] || {}).length > 0 || (this.pre_mode === 'carry' && s in this.prev),
        has_fc: Object.keys(this.fc[s] || {}).length > 0,
        po_total: pyRound(sumVals(this.po[s])),
        fc_total: pyRound(sumVals(this.fc[s])),
        selection_qty: selq, pcd, stock: b.stock, production: b.production,
      };
    });
  }

  /** PO quantity dated before the first weekly column (Oct/Nov) per plan style - not written when Oct/Nov is blank. */
  before_start() {
    const out = {};
    for (const b of this.blocks) {
      let q = 0;
      for (const [m, v] of Object.entries(this.po_total(b.style, this.block_unit(b)))) if (m < this.w0) q += v;
      if (q) out[b.style] = q;
    }
    return out;
  }
}

module.exports = { Model, d2s, uk, ck };
