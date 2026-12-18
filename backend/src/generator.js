'use strict';
/**
 * Writes the Stimulation workbook in the layout of the team's original file (port of stim/generator.py).
 *
 * Top section : the Weekly plan rows exactly as in the Weekly plan file (Merchant stays empty there).
 * Style blocks: only the 'PO received' and 'FC WK n' rows are filled (PO received also fills the month columns
 * Sep / Oct / Nov ... that come before the weekly columns). Everything else (Total Plan, Cumulative, G.TTL,
 * Difference, Production) is left empty for the team. Selection Qty, PCD, Stock and Sel GAP come from the
 * Selection file. Weekly columns = the dates of the Weekly plan sheet.
 */
const ExcelJS = require('exceljs');
const { Model } = require('./engine');
const { parseIso, MONTHS } = require('./util');

class UserError extends Error {}

const PRE = 12; // first month column (L). Month columns (Sep, Oct, Nov ...) follow, then the weekly columns
const HEAD = ['Group', 'Row name', 'Merchant', 'Order description', 'Style', 'Customer', 'Selection Qty', 'PCD',
  'Sel GAP', 'Stock', 'Production'];
const FILL = {
  'Total Plan': '92D050', Cumulative: '92D050', 'PO received': '00B0F0', FC: '00B0F0', 'G.TTL': '00B0F0', Difference: 'FFC000',
};
const HEAD_FILL = 'F4B183';
const WIDTH = {
  A: 11.1, B: 10.3, C: 16.6, D: 28.9, E: 13.7, F: 23.9, G: 10.6, H: 8.9, I: 13.0, J: 13.0, K: 11.7, L: 7.0, M: 13.0, N: 11.14,
};

const THIN = { style: 'thin' };
const BOX = { top: THIN, left: THIN, bottom: THIN, right: THIN };
const CENTER = { horizontal: 'center', vertical: 'middle' };
const solid = (hex) => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${hex}` } });

function colLetter(n) {
  let s = '';
  while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

const utcDate = (iso) => { const { y, m, d } = parseIso(iso); return new Date(Date.UTC(y, m - 1, d)); };
const num = (v) => (typeof v === 'string' && /^\d+$/.test(v) ? parseInt(v, 10) : v);
const monthYearLabel = (ym) => {
  const [year, month] = ym.split('-');
  return `${MONTHS[Number(month) - 1]}-${year.slice(-2)}`;
};
const overMonthYearLabel = (label) => {
  const match = /^([A-Za-z]{3})\((\d{4})\)$/.exec(label);
  return match ? `${match[1]}-${match[2].slice(-2)}` : label;
};

/** Returns {buffer, info}. */
async function buildWorkbook(db, includeOe = null, preMode = null) {
  const m = await Model.create(db, includeOe, preMode);
  if (!m.blocks.length) throw new UserError('No Line plan yet - upload the Line plan (WEEKLYPLAN) first (Upload tab).');
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(m.fc_week ? `WK-${m.fc_week}` : 'Stimulation');
  const n = m.n;
  const FIRST = m.first_col;                       // first weekly column (N when there are only Oct + Nov)
  const last = FIRST + n - 1;                      // last weekly column
  const overCols = Array.from({ length: m.n_over }, (_, i) => last + 1 + i);
  const fcxCols = Array.from({ length: m.fc_extra }, (_, i) => last + 1 + i);
  const end = fcxCols.length ? fcxCols[fcxCols.length - 1] : last;
  const sheetEnd = Math.max(end, ...overCols);
  const cell = (r, c) => ws.getCell(r, c);

  // ---- header row
  const heads = {};
  HEAD.forEach((h, i) => { heads[i + 1] = h; });
  m.pre_months.forEach((ym, i) => { heads[PRE + i] = monthYearLabel(ym); });
  for (let c = 1; c <= sheetEnd; c++) {
    const ce = cell(1, c);
    if (c in heads) ce.value = heads[c];
    else if (c >= FIRST && c <= last) { ce.value = utcDate(m.weeks[c - FIRST]); ce.numFmt = 'mm-dd-yy'; }
    else if (c === last + 1) ce.value = '13th nxt';
    if (c <= sheetEnd) {
      ce.fill = solid(HEAD_FILL);
      ce.font = { name: 'Calibri', size: ([1, 2, 4, 6].includes(c) || c >= FIRST) ? 9 : 10, bold: true };
      ce.alignment = CENTER;
      ce.border = BOX;
    }
  }

  // ---- top section: the Weekly plan rows (Group, Row name, Order description, Customer, Production start, weekly qty)
  // Copied as they are in the Weekly plan file. Merchant is left empty (the Weekly plan has no Merchant column).
  const TOTAL_FILL = solid('A9D08E');
  let r = 2;
  for (const pr of m.plan_rows) {
    const tot = !!pr.is_total;
    const vals = { 1: pr.group_name, 2: pr.row_name, 4: num(pr.order_desc), 6: pr.customer };
    for (let c = 1; c <= sheetEnd; c++) {
      const ce = cell(r, c);
      const v = vals[c];
      if (v !== undefined && v !== null) ce.value = v;
      ce.border = BOX;
      ce.alignment = CENTER;
      ce.font = { name: 'Calibri', size: 9 };
      if (tot) ce.fill = TOTAL_FILL;
    }
    cell(r, 5).value = { formula: `LEFT(D${r},6)` };
    if (pr.prod_date) { cell(r, 11).value = utcDate(pr.prod_date); cell(r, 11).numFmt = 'mm-dd-yy'; }
    const q = m.plan_qty[pr.id] || {};
    m.weeks.forEach((w, i) => { cell(r, FIRST + i).value = q[w] || 0; }); // weekly columns = the dates of the Weekly plan
    r += 1;
  }
  const topRows = r - 2;

  // ---- 6 rows per style
  for (const b of m.blocks) {
    const d = m.compute(b);
    const labels = ['Total Plan', 'Cumulative', 'PO received', m.fc_week ? `FC WK  ${m.fc_week}` : 'FC', 'G.TTL', 'Difference'];
    labels.forEach((lab, k) => {
      const rr = r + k;
      const vals = { 1: b.group_name, 3: b.merchant, 4: num(b.style), 5: num(b.style), 6: lab };
      for (let c = 1; c <= sheetEnd; c++) {
        const ce = cell(rr, c);
        const v = vals[c];
        if (v !== undefined && v !== null) ce.value = v;
        ce.border = BOX;
        ce.alignment = CENTER;
        ce.font = { name: 'Calibri', size: 8, bold: c <= 6 };
      }
      const key = lab.startsWith('FC') ? 'FC' : lab;
      cell(rr, 6).fill = solid(FILL[key]);
      if (lab === 'Difference') cell(rr, 5).font = { name: 'Calibri', size: 8, bold: true, color: { argb: 'FFFF0000' } };
    });
    const po = r + 2;
    const fc = r + 3;
    const cum = r + 1;
    d.pre.forEach((v, i) => { if (v) cell(po, PRE + i).value = v; }); // month columns: PO dated before the first weekly column
    for (let i = 0; i < n; i++) {
      cell(po, FIRST + i).value = d.po[i];
      cell(fc, FIRST + i).value = d.fc[i];
    }
    overCols.forEach((col, k) => { // PO after the last weekly column, one column per month
      if (d.over_labels[k]) cell(cum, col).value = overMonthYearLabel(d.over_labels[k]);
      cell(po, col).value = d.over[k];
    });
    fcxCols.forEach((col, k) => { cell(fc, col).value = d.fc_extra[k]; }); // extra forecast weeks after the last weekly column
    // Selection Qty, PCD, Stock (from the Selection file: unit + style) and Sel GAP on the Cumulative row
    if (d.selection !== null && d.selection !== undefined) { cell(cum, 7).value = d.selection; cell(cum, 7).numFmt = '#,##0'; }
    if (d.pcd) { cell(cum, 8).value = utcDate(d.pcd); cell(cum, 8).numFmt = 'dd-mmm'; }
    if (d.stock !== null && d.stock !== undefined) { cell(cum, 10).value = d.stock; cell(cum, 10).numFmt = '#,##0'; }
    cell(cum, 9).value = { formula: `SUM(L${po}:${colLetter(end)}${po})+SUM(L${fc}:${colLetter(end)}${fc})-G${cum}` };
    cell(cum, 9).numFmt = '#,##0;[Red]-#,##0';
    r += 6;
  }
  for (let c = 1; c <= sheetEnd; c++) {
    ws.getColumn(c).width = (c < PRE || c >= FIRST) ? (WIDTH[colLetter(c)] || 13.0) : 9.0001; // 9.0001: ExcelJS drops a width of exactly 9 (its default)
  }
  ws.autoFilter = `A1:${colLetter(sheetEnd)}${r - 1}`;
  const buffer = await wb.xlsx.writeBuffer();
  return {
    buffer,
    info: {
      sheet: ws.name, rows: r - 1, plan_rows: topRows, styles: m.blocks.length, first_week: m.w0,
      month_columns: m.header_labels(), last_week: m.last, pre_mode: m.pre_mode, fc_week: m.fc_week,
    },
  };
}

module.exports = { buildWorkbook, UserError };
