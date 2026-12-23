'use strict';
/**
 * Readers for the weekly input files (port of stim/parsers.py).
 * Every reader returns plain data; nothing here touches the database.
 *
 *   PO files (one per merchant group) -> rows of [style, ehd_date, qty, unit]
 *   OE files (new orders)             -> rows of [style, ehd_date, qty]
 *   Forecast file                     -> {style: {monday: qty}} + forecast week number
 *   Line plan (WEEKLYPLAN)            -> plan rows
 *   Selection Qty / PCD file          -> rows of {unit, style, qty, pcd, stock, row}
 */
const { XlsxBook } = require('./xlsxReader');
const {
  addDays, mondayOf, isoWeekMonday, isoWeekNumber, toDate, normStyle, toNum, unitOf,
} = require('./util');

const STYLE_KEYS = ['STYLE NO', 'STYLE'];
const DATE_KEYS = ['FTY EHD', 'FACTORY EHD', 'ACTUAL EHD'];
const QTY_KEYS = ['TOTAL QTY', 'TOTAL'];
const OE_DATE_KEYS = ['EHD - SUPPLIER HANDOVER DATE', 'ACTUAL HO', 'SHAHI EHD'];
const MAX_COLS = 70;

class ParseError extends Error {}

const norm = (v) => (v === null || v === undefined ? '' : String(v).trim().toUpperCase().replace(/\s+/g, ' '));
const headerText = (v) => v instanceof Date ? toDate(v) : String(v).trim();
const at = (row, i) => (i < row.length && row[i] !== undefined ? row[i] : null);
const findIdx = (cells, keys) => cells.findIndex((c) => keys.includes(c));

function fmtName(sheet, dateKey) {
  if (dateKey === 'FTY EHD') return 'SOLOGNAC / Caperlan / Btwin MC';
  if (dateKey === 'ACTUAL EHD') return 'Quechua NH (Decathlon Qty) file';
  if (sheet.trim().toUpperCase() === 'SHAHI') return 'Inesis / Kimjaly / Quechua MH MC';
  return 'Forclaz / Simond MC';
}

async function withBook(path, fn) {
  const book = await XlsxBook.open(path);
  try {
    return await fn(book);
  } finally {
    book.close();
  }
}

// ---------------------------------------------------------------- PO (MC) files
async function parsePo(path) {
  return withBook(path, async (book) => {
    for (let si = 0; si < book.sheets.length; si++) {
      const sn = book.sheets[si].name;
      const heads = await book.headRows(si, 10, MAX_COLS);
      let found = null;
      for (let hi = 0; hi < heads.length; hi++) {
        const cells = heads[hi].map(norm);
        const sc = findIdx(cells, STYLE_KEYS);
        const dc = findIdx(cells, DATE_KEYS);
        const qc = findIdx(cells, QTY_KEYS);
        if (sc >= 0 && dc >= 0 && qc >= 0) {
          const uc = cells.findIndex((c) => c === 'UNIT');
          found = { hi, sc, dc, qc, dname: cells[dc], qname: cells[qc], uc: uc >= 0 ? uc : null };
          break;
        }
      }
      if (!found) continue;
      const { hi, sc, dc, qc, dname, qname, uc } = found;
      const out = [];
      let skippedNoQty = 0;
      let skippedNoDate = 0;
      await book.eachRow(si, (r, row) => {
        const style = normStyle(at(row, sc));
        if (!style) return;
        const d = toDate(at(row, dc));
        const q = toNum(at(row, qc));
        if (d === null) { skippedNoDate++; return; }
        if (q === null) { skippedNoQty++; return; }
        out.push([style, d, q, uc !== null ? unitOf(at(row, uc)) : null]);
      }, { fromRow: hi + 2 });
      if (!out.length) throw new ParseError(`Sheet '${sn}' has the right headers but no usable order rows.`);
      return {
        format: fmtName(sn, dname),
        rows: out,
        detail: {
          sheet: sn, header_row: hi + 1, style_col: sc + 1, date_col: `${dname} (col ${dc + 1})`,
          qty_col: `${qname} (col ${qc + 1})`, unit_col: uc !== null ? uc + 1 : null,
          skipped_no_date: skippedNoDate, skipped_no_qty: skippedNoQty,
          headers_used: {
            style: headerText(heads[hi][sc]),
            date: headerText(heads[hi][dc]),
            qty: headerText(heads[hi][qc]),
            ...(uc !== null ? { unit: headerText(heads[hi][uc]) } : {}),
          },
        },
      };
    }
    throw new ParseError('No sheet with STYLE + TOTAL QTY + EHD columns was found.');
  });
}

// ---------------------------------------------------------------------- OE files
async function parseOe(path) {
  return withBook(path, async (book) => {
    for (let si = 0; si < book.sheets.length; si++) {
      const sn = book.sheets[si].name;
      const heads = await book.headRows(si, 6, MAX_COLS);
      for (let hi = 0; hi < heads.length; hi++) {
        const cells = heads[hi].map(norm);
        const ic = cells.indexOf('IMAN CODE');
        const qc = cells.indexOf('ORDERED QTY');
        const dcs = OE_DATE_KEYS.filter((k) => cells.includes(k)).map((k) => cells.indexOf(k));
        if (ic < 0 || qc < 0 || !dcs.length) continue;
        const scI = cells.indexOf('SUB-STATUS');
        const sc = scI >= 0 ? scI : null;
        const out = [];
        let blank = 0;
        let refused = 0;
        let last = hi + 1; // row number of the last row seen
        await book.eachRow(si, (r, row) => {
          blank += r - last - 1; // empty rows that the xlsx file does not store
          last = r;
          if (blank > 200) return false; // big extraction files have a million empty rows
          const style = normStyle(at(row, ic));
          if (!style) {
            blank++;
            if (blank > 200) return false;
            return undefined;
          }
          blank = 0;
          if (sc !== null && norm(at(row, sc)) === 'REFUSED') { refused++; return undefined; }
          let d = null;
          for (const i of dcs) { const x = toDate(at(row, i)); if (x) { d = x; break; } }
          const q = toNum(at(row, qc));
          if (d === null || q === null) return undefined;
          out.push([style, d, q]);
          return undefined;
        }, { fromRow: hi + 2 });
        if (!out.length) throw new ParseError(`OE sheet '${sn}' has no usable rows.`);
        return {
          format: 'OE / Extraction (new orders)',
          rows: out,
          detail: {
            sheet: sn, refused_rows_ignored: refused, date_cols: dcs.map((i) => cells[i]),
            headers_used: {
              style: headerText(heads[hi][ic]),
              qty: headerText(heads[hi][qc]),
              dates: dcs.map((i) => headerText(heads[hi][i])),
              ...(sc !== null ? { status: headerText(heads[hi][sc]) } : {}),
            },
          },
        };
      }
    }
    throw new ParseError('No OE sheet (IMAN Code + Ordered qty + handover date) was found.');
  });
}

// --------------------------------------------------------------------- Forecast
/**
 * week: use the tab 'Week NN' with that number (Stimulation week 45 must use forecast tab 45).
 * Without it the highest week number in the file is used.
 */
async function parseForecast(path, { sheet = null, week = null } = {}) {
  return withBook(path, async (book) => {
    const names = book.sheetNames();
    const wk = [];
    for (const n of names) {
      const m = /^week\s*(\d+)/i.exec(n.trim());
      if (m) wk.push([parseInt(m[1], 10), n]);
    }
    const maxWk = () => wk.reduce((a, b) => (b[0] > a[0] || (b[0] === a[0] && b[1] > a[1]) ? b : a));
    if (sheet === null && week !== null) {
      const hit = wk.filter(([w]) => w === parseInt(week, 10)).map(([, n]) => n);
      if (!hit.length) {
        throw new ParseError(`This forecast file has no tab for week ${week}. Tabs found: `
          + wk.slice(-6).map(([, n]) => n).join(', ') + ' ...');
      }
      sheet = hit[0];
    }
    if (sheet === null) sheet = wk.length ? maxWk()[1] : names[names.length - 1];
    const m = /^week\s*(\d+)/i.exec(sheet.trim());
    let fcWeek = m ? parseInt(m[1], 10) : null;
    const si = names.indexOf(sheet);
    const head = (await book.headRows(si, 1))[0];
    const hn = head.map(norm);
    if (!hn.includes('CC')) throw new ParseError(`Forecast sheet '${sheet}' has no 'CC' (style) column.`);
    const cc = hn.indexOf('CC');
    const kf = hn.includes('KEY FIGURES') ? hn.indexOf('KEY FIGURES') : null;
    const wcols = new Map();
    const weekHeaders = [];
    head.forEach((h, i) => {
      const n = toNum(h);
      if (n !== null && Math.trunc(n) >= 1 && Math.trunc(n) <= 53) {
        const yr = Math.round((n - Math.trunc(n)) * 10000);
        if (yr >= 2000 && yr <= 2100 && i > cc) {
          wcols.set(i, isoWeekMonday(Math.trunc(n), yr));
          weekHeaders.push(headerText(h));
        }
      }
    });
    if (!wcols.size) throw new ParseError('No week columns like 45.2026 found in the forecast sheet.');
    const data = new Map(); // style -> Map(monday -> qty)
    let nRows = 0;
    await book.eachRow(si, (r, row) => {
      const style = normStyle(at(row, cc));
      if (!style) return;
      if (kf !== null && at(row, kf) !== null && norm(at(row, kf)) !== 'PLANNED DO (EHD)') return;
      nRows++;
      let d = data.get(style);
      if (!d) { d = new Map(); data.set(style, d); }
      for (const [i, mon] of wcols) {
        const q = i < row.length ? toNum(row[i]) : null;
        if (q) d.set(mon, (d.get(mon) || 0) + q);
      }
    }, { fromRow: 2 });
    const mons = [...wcols.values()].sort();
    const first = mons[0];
    if (fcWeek === null) fcWeek = isoWeekNumber(first);
    return {
      format: 'Forecast', fc_week: fcWeek, first_monday: first, data, n_rows: nRows,
      detail: {
        sheet, sheets_in_file: names.length, latest_tab_in_file: wk.length ? maxWk()[1] : null,
        weeks: `${first} .. ${mons[mons.length - 1]}`,
        headers_used: {
          style: headerText(head[cc]),
          ...(kf !== null ? { key_figures: headerText(head[kf]) } : {}),
          week_columns: weekHeaders,
        },
      },
    };
  });
}

// ------------------------------------------------------------ Line plan (WEEKLYPLAN)
/**
 * WEEKLYPLAN (line plan) sheet: Group, Row name, Order description, Customer, Production start, weekly Mondays.
 * The Stimulation weekly columns are exactly the weekly dates of this sheet (first date .. last date).
 */
async function parseLineplan(path, shiftWeeks = 0) {
  return withBook(path, async (book) => {
    let si = book.sheets.findIndex((s) => s.name.toLowerCase().includes('plan'));
    if (si < 0) si = 0;
    const ws = await book.loadSheet(si);
    const hdr = [];
    const rawHeaders = [];
    for (let c = 1; c <= 5; c++) {
      const v = ws.get(1, c);
      rawHeaders.push(headerText(v));
      hdr.push(String(v === null || v === '' || v === 0 || v === false ? '' : v).trim().toLowerCase());
    }
    if (hdr[0] !== 'group' || hdr[1] !== 'row name' || hdr[2] !== 'order description') {
      throw new ParseError('Not a line plan sheet (expected Group, Row name, Order description, Customer, Production start).');
    }
    const wcols = new Map();
    const weekHeaders = [];
    let c = 6;
    while (ws.get(1, c) instanceof Date) {
      wcols.set(c, addDays(mondayOf(toDate(ws.get(1, c))), 7 * shiftWeeks));
      weekHeaders.push(headerText(ws.get(1, c)));
      c++;
    }
    if (!wcols.size) throw new ParseError('Line plan has no weekly date headers from column F.');
    const rows = [];
    for (let r = 2; r <= ws.maxRow; r++) {
      if (ws.get(r, 1) === null) continue;
      const d = ws.get(r, 3);
      const qty = new Map();
      for (const [col, mon] of wcols) {
        const v = ws.get(r, col);
        if (typeof v === 'number' && v) qty.set(mon, v);
      }
      const isTot = (String(ws.get(r, 2)).trim() === '-' || String(d).trim() === '-') ? 1 : 0;
      rows.push({
        excel_row: r, group: ws.get(r, 1), row_name: ws.get(r, 2), desc: d, customer: ws.get(r, 4),
        prod_date: toDate(ws.get(r, 5)), is_total: isTot, qty, style: isTot ? null : normStyle(d),
      });
    }
    const styles = [...new Set(rows.filter((x) => x.style).map((x) => x.style))].sort();
    const mons = [...wcols.values()].sort();
    return {
      format: 'Line plan (WEEKLYPLAN)', rows, styles, w0: mons[0],
      detail: {
        plan_rows: rows.length, styles: styles.length, first_week: mons[0], last_week: mons[mons.length - 1],
        n_weeks: wcols.size, sheet: book.sheets[si].name,
        headers_used: {
          group: rawHeaders[0],
          row_name: rawHeaders[1],
          order_description: rawHeaders[2],
          customer: rawHeaders[3],
          production_start: rawHeaders[4],
          week_columns: weekHeaders,
        },
      },
    };
  });
}

// ---------------------------------------------------------------- Selection Qty / PCD
const SEL_HEADERS = { unit: 'UNIT', style: 'FG IMAN CODE', qty: 'FINAL SELECTION QTY', pcd: 'PCD' };

function stockColumn(headers) {
  const normalized = headers.map((v, i) => [norm(v), i]);
  const exact = normalized.filter(([h]) => h === 'STOCK');
  if (exact.length) return exact[0][1];
  const matches = normalized.filter(([h]) => h.startsWith('STOCK') || h.includes('STOCK'));
  return matches.length === 1 ? matches[0][1] : null;
}

/**
 * Selection Qty / PCD sheet. Columns are found by header name (UNIT, FG IMAN CODE, FINAL SELECTION QTY, PCD)
 * in the first rows of any sheet, so the sheet name and column letters may change from week to week.
 */
async function parseSelection(path) {
  return withBook(path, async (book) => {
    let missingNote = null;
    for (let si = 0; si < book.sheets.length; si++) {
      const title = book.sheets[si].name;
      const heads = await book.headRows(si, 8, 120);
      let headRow = null;
      let cols = {};
      for (let i = 0; i < heads.length; i++) {
        const names = {};
        heads[i].forEach((v, j) => { if (v !== null && v !== undefined) names[norm(v)] = j; });
        if ('FG IMAN CODE' in names && 'UNIT' in names) { headRow = i + 1; cols = names; break; }
      }
      if (headRow === null) continue;
      const miss = Object.values(SEL_HEADERS).filter((h) => !(h in cols));
      if (miss.length) { missingNote = `Sheet '${title}': header(s) not found: ${miss.join(', ')}.`; continue; }
      const ui = cols[SEL_HEADERS.unit];
      const sti = cols[SEL_HEADERS.style];
      const qi = cols[SEL_HEADERS.qty];
      const pi = cols[SEL_HEADERS.pcd];
      const siStock = stockColumn(heads[headRow - 1]);
      if (siStock === null) console.warn(`Sheet '${title}': STOCK header not found; Stock will be left empty.`);
      const rows = [];
      await book.eachRow(si, (n, row) => {
        const style = sti < row.length ? normStyle(row[sti]) : null;
        const unit = ui < row.length ? unitOf(row[ui]) : null;
        if (!style || !unit) return;
        rows.push({
          unit, style, qty: qi < row.length ? toNum(row[qi]) : null,
          pcd: pi < row.length ? toDate(row[pi]) : null,
          stock: siStock !== null && siStock < row.length ? toNum(row[siStock]) : null, row: n,
        });
      }, { fromRow: headRow + 1 });
      if (!rows.length) throw new ParseError(`Sheet '${title}': no data rows under the headers.`);
      const keys = new Set(rows.map((r) => `${r.unit}\u0001${r.style}`)).size;
      const actualHeaders = heads[headRow - 1];
      return {
        format: 'Selection Qty / PCD',
        rows,
        detail: {
          sheet: title, header_row: headRow, rows: rows.length, keys,
          headers_used: {
            unit: headerText(actualHeaders[ui]),
            style: headerText(actualHeaders[sti]),
            qty: headerText(actualHeaders[qi]),
            pcd: headerText(actualHeaders[pi]),
            ...(siStock !== null ? { stock: headerText(actualHeaders[siStock]) } : {}),
          },
        },
      };
    }
    throw new ParseError(missingNote
      || 'Not a Selection Qty / PCD file (needs the headers UNIT, FG IMAN CODE, FINAL SELECTION QTY, PCD).');
  });
}

module.exports = { ParseError, parsePo, parseOe, parseForecast, parseLineplan, parseSelection };
