'use strict';
/** Stores parsed files in the database (port of stim/service.py). */
const parsers = require('./parsers');
const { ParseError } = parsers;
const { setSetting } = require('./db');
const { addDays, weekday, normStyle, cmpStr } = require('./util');

const j = (v) => JSON.stringify(v);

async function newUpload(db, kind, fmt, filename, nRows, detail) {
  const r = await db.run('INSERT INTO uploads(kind, format, filename, n_rows, detail) VALUES(?,?,?,?,?)',
    [kind, fmt, filename, nRows, j(detail)]);
  return r.insertId;
}

/**
 * MC rows: [style, ehd, qty, unit]. OE rows have no unit (3 values) and are stored with unit NULL.
 * A newer MC file replaces older rows of the SAME unit + style (quantities are never added). Every such
 * overlap is saved in po_conflicts and shown in the web page; the month columns of that style stay blank.
 */
async function storePo(db, parsed, filename, kind = 'po') {
  const rows = parsed.rows.map((r) => [r[0], r[1], r[2], r.length > 3 ? r[3] : null]);
  const uid = await newUpload(db, kind, parsed.format, filename, rows.length, parsed.detail);
  await db.bulk('INSERT INTO po_lines(upload_id, style, ehd, monday, qty, unit) VALUES ?',
    rows.map(([s, d, q, u]) => [uid, s, d, addDays(d, -weekday(d)), q, u]));
  const styles = new Set(rows.map((r) => r[0]));
  let replaced = 0;
  const conflicts = [];
  if (kind === 'po') {
    const pairs = new Map();
    for (const r of rows) pairs.set(`${r[0]}\u0001${r[3] === null ? '' : r[3]}`, [r[0], r[3]]);
    const newPairs = [...pairs.values()].sort((a, b) => cmpStr(a[0], b[0]) || cmpStr(a[1] || '', b[1] || ''));
    for (const [st, un] of newPairs) {
      // older rows of the same style whose unit is the same (or unknown on one side)
      const old = await db.all(
        `SELECT p.upload_id, u.filename, p.unit, SUM(p.qty) q FROM po_lines p JOIN uploads u ON u.id=p.upload_id
         WHERE u.kind='po' AND p.upload_id != ? AND p.style=?
           AND (p.unit <=> ? OR p.unit IS NULL OR ? IS NULL)
         GROUP BY p.upload_id, u.filename, p.unit`, [uid, st, un, un]);
      for (const o of old) {
        const newQ = rows.filter((r) => r[0] === st && (un === null || r[3] === un)).reduce((a, r) => a + r[2], 0);
        if (o.filename !== filename) { // same file name = the team's refreshed version, not a conflict
          await db.run('INSERT INTO po_conflicts(upload_id, style, unit, old_file, new_file, old_qty, new_qty) VALUES(?,?,?,?,?,?,?)',
            [uid, st, un || o.unit, o.filename, filename, o.q, newQ]);
          conflicts.push({ style: st, unit: un || o.unit, old_file: o.filename });
        }
        const del = await db.run('DELETE FROM po_lines WHERE upload_id=? AND style=? AND unit <=> ?', [o.upload_id, st, o.unit]);
        replaced += del.affectedRows;
      }
    }
    for (const r of await db.all("SELECT id FROM uploads WHERE kind='po'")) {
      const n = (await db.one('SELECT COUNT(*) c FROM po_lines WHERE upload_id=?', [r.id])).c;
      if (n === 0 && r.id !== uid) await db.run('DELETE FROM uploads WHERE id=?', [r.id]);
      else await db.run('UPDATE uploads SET n_rows=? WHERE id=?', [n, r.id]);
    }
  }
  return {
    upload_id: uid, kind, format: parsed.format, rows: rows.length, styles: styles.size,
    old_rows_replaced: replaced, conflicts: conflicts.length, detail: parsed.detail,
  };
}

async function storeForecast(db, parsed, filename) {
  await db.run("DELETE FROM uploads WHERE kind='forecast'"); // one forecast at a time (cascade)
  const det = { ...parsed.detail, fc_week: parsed.fc_week, first_monday: parsed.first_monday };
  const uid = await newUpload(db, 'forecast', 'Forecast', filename, parsed.n_rows, det);
  const rows = [];
  for (const [s, d] of parsed.data) for (const [m, q] of d) rows.push([uid, s, m, q]);
  await db.bulk('INSERT INTO fc_weekly(upload_id, style, monday, qty) VALUES ?', rows);
  return { upload_id: uid, kind: 'forecast', format: 'Forecast', styles: parsed.data.size, fc_week: parsed.fc_week, detail: det };
}

/**
 * Replace plan rows by the line plan and restrict the style list to the styles found in it.
 * Selection Qty / PCD / Stock / Production / Merchant are kept from the earlier plan where known.
 */
async function storeLineplan(db, parsed, filename) {
  const oldBlocks = {};
  for (const r of await db.all('SELECT * FROM plan_blocks')) oldBlocks[r.style] = { ...r };
  const oldRows = (await db.all('SELECT * FROM plan_rows')).map((r) => ({ ...r }));
  const merch = new Map();
  for (const r of oldRows) {
    const st = r.order_desc ? normStyle(r.order_desc) : null;
    merch.set(j([r.group_name, r.row_name, st]), r.merchant);
  }
  const prev = await db.one("SELECT id FROM uploads WHERE kind='plan'");
  let uid;
  if (prev) {
    uid = prev.id;
    await db.run('DELETE FROM plan_qty'); await db.run('DELETE FROM plan_rows');
    await db.run('DELETE FROM plan_blocks');
    const fn = (await db.one('SELECT filename FROM uploads WHERE id=?', [uid])).filename;
    await db.run('UPDATE uploads SET filename=?, detail=? WHERE id=?', [`${filename} + ${fn}`, j(parsed.detail), uid]);
  } else {
    uid = await newUpload(db, 'plan', parsed.format, filename, parsed.rows.length, parsed.detail);
    await db.run('DELETE FROM plan_qty'); await db.run('DELETE FROM plan_rows'); await db.run('DELETE FROM plan_blocks');
  }
  const idsByStyle = new Map();
  const first = new Map();
  const qtyRows = [];
  let seq = 0;
  for (const pr of parsed.rows) {
    let m = merch.get(j([pr.group, pr.row_name, pr.style]));
    if ((m === undefined || m === null) && pr.style in oldBlocks) m = oldBlocks[pr.style].merchant;
    if (m === undefined) m = null;
    const cur = await db.run(
      `INSERT INTO plan_rows(seq, upload_id, group_name, row_name, merchant, order_desc, customer, prod_date, is_total)
       VALUES(?,?,?,?,?,?,?,?,?)`,
      [seq, uid, pr.group, pr.row_name, m, pr.desc === null || pr.desc === undefined ? null : String(pr.desc),
        pr.customer, pr.prod_date, pr.is_total]);
    seq += 1;
    for (const [mm, q] of pr.qty) qtyRows.push([cur.insertId, mm, q]);
    if (pr.style) {
      if (!idsByStyle.has(pr.style)) idsByStyle.set(pr.style, []);
      idsByStyle.get(pr.style).push(cur.insertId);
      if (!first.has(pr.style)) first.set(pr.style, [pr, m]);
    }
  }
  await db.bulk('INSERT INTO plan_qty(plan_row_id, monday, qty) VALUES ?', qtyRows);
  const order = [...first.keys()]; // same order as the styles first appear in the line plan
  const blockRows = order.map((s, i) => {
    const ob = oldBlocks[s];
    const [pr, m] = first.get(s);
    return [s, i, uid, ob ? ob.group_name : pr.group, ob ? ob.merchant : m,
      ob ? ob.style_label : String(pr.desc), ob ? ob.selection_qty : null, ob ? ob.pcd : null,
      ob ? ob.stock : null, ob ? ob.production : null, j(idsByStyle.get(s))];
  });
  await db.bulk(`INSERT INTO plan_blocks(style, seq, upload_id, group_name, merchant, style_label, selection_qty, pcd,
                 stock, production, plan_row_ids) VALUES ?`, blockRows);
  const dropped = Object.keys(oldBlocks).filter((s) => !idsByStyle.has(s)).sort(cmpStr);
  const added = [...idsByStyle.keys()].filter((s) => !(s in oldBlocks)).sort(cmpStr);
  return {
    upload_id: uid, kind: 'plan', format: parsed.format, styles: order.length, plan_rows: parsed.rows.length,
    first_week: parsed.w0, detail: { ...parsed.detail, new_styles: added, dropped_styles: dropped },
  };
}

async function storeSelection(db, parsed, filename) {
  await db.run("DELETE FROM uploads WHERE kind='selection'"); // one selection file at a time (cascade)
  const uid = await newUpload(db, 'selection', parsed.format, filename, parsed.rows.length, parsed.detail);
  await db.bulk('INSERT INTO selection(upload_id, unit, style, qty, pcd, stock, src_row) VALUES ?',
    parsed.rows.map((r) => [uid, r.unit, r.style, r.qty, r.pcd, r.stock, r.row]));
  return { upload_id: uid, kind: 'selection', format: parsed.format, rows: parsed.rows.length, styles: parsed.detail.keys, detail: parsed.detail };
}

/** hint: auto | po | oe | forecast | lineplan | selection */
async function ingest(db, path, filename, hint = 'auto', fcWeek = null) {
  const low = filename.toLowerCase();
  let order;
  if (hint === 'auto') {
    if (low.includes('forecast')) order = ['forecast'];
    else if (['weeklyplan', 'weekly plan', 'line plan', 'lineplan', 'weekplan'].some((k) => low.includes(k))) order = ['lineplan'];
    else if (low.includes('stimulation') || low.includes('simulation')) {
      throw new ParseError('A Stimulation file is not needed any more. Upload the Line plan (WEEKLYPLAN), the Forecast and the MC files.');
    } else if (low.includes('selection') || low.includes('pcd')) order = ['selection'];
    else if (low.startsWith('oe') || low.includes('extraction') || low.includes('oe_') || low.includes('oe-')) order = ['oe', 'po'];
    else order = ['po', 'oe', 'forecast', 'lineplan', 'selection'];
  } else {
    order = [hint];
  }
  const errors = [];
  for (const kind of order) {
    try {
      if (kind === 'po') {
        const parsed = await parsers.parsePo(path);
        parsed.detail.original_filename = filename;
        return await storePo(db, parsed, filename);
      }
      if (kind === 'oe') {
        const parsed = await parsers.parseOe(path);
        parsed.detail.original_filename = filename;
        return await storePo(db, parsed, filename, 'oe');
      }
      if (kind === 'forecast') {
        if (!fcWeek) {
          throw new ParseError("Please type the Forecast tab number (for example 45) in the box 'Forecast tab to use' and upload the Forecast file again.");
        }
        const parsed = await parsers.parseForecast(path, { week: fcWeek });
        parsed.detail.original_filename = filename;
        return await storeForecast(db, parsed, filename);
      }
      if (kind === 'selection') {
        const parsed = await parsers.parseSelection(path);
        parsed.detail.original_filename = filename;
        return await storeSelection(db, parsed, filename);
      }
      if (kind === 'lineplan') {
        const parsed = await parsers.parseLineplan(path);
        parsed.detail.original_filename = filename;
        return await storeLineplan(db, parsed, filename);
      }
    } catch (e) {
      if (e instanceof ParseError) errors.push(`${kind}: ${e.message}`);
      else throw e;
    }
  }
  throw new ParseError(errors.join(' | ') || 'Unknown file type');
}

module.exports = { ingest, storePo, storeForecast, storeLineplan, storeSelection, ParseError, setSetting };
