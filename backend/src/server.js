'use strict';
/**
 * Stimulation file automation - Node.js (Express) backend  (port of app.py).
 * Start:  npm start     then open http://localhost:5000  (or the Angular dev server on http://localhost:4200)
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env'), quiet: true });

const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const multer = require('multer');
const cors = require('cors');

const db = require('./db');
const service = require('./service');
const { ParseError } = require('./parsers');
const { Model } = require('./engine');
const { buildWorkbook, UserError } = require('./generator');
const { normStyle, pyRound, pyInt, fmtInt, parseIso, weekday, addDays, cmpStr } = require('./util');

const UPLOAD_DIR = path.join(os.tmpdir(), 'stimulation-uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
const upload = multer({ dest: UPLOAD_DIR, limits: { fileSize: 200 * 1024 * 1024 } });

const app = express();
app.use(cors());
app.use(express.json({ limit: '5mb' }));

const err = (res, msg, code = 400) => res.status(code).json({ error: msg });

/** strict YYYY-MM-DD -> true when it is a real calendar date */
function validIso(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const { y, m, d } = parseIso(s);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

const fixName = (n) => (/[\u0080-\u00ff]/.test(n) ? Buffer.from(n, 'latin1').toString('utf8') : n);

// ------------------------------------------------------------------ upload
app.post('/api/upload', upload.array('file'), async (req, res) => {
  const files = req.files || [];
  const hint = req.body.kind || 'auto';
  const fcWeek = req.body.fc_week ? parseInt(req.body.fc_week, 10) : null;
  if (!files.length) return err(res, 'No file received.');
  const results = [];
  for (const f of files) {
    const name = path.basename(fixName(f.originalname || 'file.xlsx'));
    try {
      if (!/\.(xlsx|xlsm)$/i.test(name)) {
        results.push({ filename: name, error: 'Only .xlsx files are supported (save .xls as .xlsx first).' });
        continue;
      }
      try {
        const r = await db.transaction((conn) => service.ingest(conn, f.path, name, hint, Number.isNaN(fcWeek) ? null : fcWeek));
        r.filename = name;
        results.push(r);
      } catch (e) {
        if (e instanceof ParseError) results.push({ filename: name, error: e.message });
        else results.push({ filename: name, error: `Could not read this file: ${e.message}` }); // keep the server alive on odd files
      }
    } finally {
      fs.unlink(f.path, () => {});
    }
  }
  res.json({ results });
});

// ------------------------------------------------------------------ status
app.get('/api/status', async (req, res) => {
  await db.connect(async (c) => {
    const ups = (await c.all('SELECT id, kind, format, filename, uploaded_at, n_rows, detail FROM uploads ORDER BY id DESC'))
      .map((r) => ({ ...r, detail: JSON.parse(r.detail || '{}') }));
    const m = await Model.create(c);
    const cov = m.coverage();
    const warn = [];
    if (!m.blocks.length) warn.push('No Line plan (WEEKLYPLAN) uploaded yet. It decides which styles are used - upload it first.');
    if (!Object.keys(m.fc).length) warn.push('No Forecast file uploaded yet.');
    if (!Object.keys(m.po).length) warn.push('No MC / PO file uploaded yet.');
    const known = new Set(m.blocks.map((b) => b.style));
    const fcu = ups.find((u) => u.kind === 'forecast');
    if (fcu && m.blocks.length && (fcu.detail.first_monday || '') > m.w0) {
      warn.push(`Forecast tab ${fcu.detail.fc_week} starts on ${fcu.detail.first_monday}, after the first Line plan week `
        + `${m.w0}. The first column(s) will have no Forecast. Please check that you typed the right Forecast tab number.`);
    }
    const noPo = cov.filter((x) => !x.has_po).map((x) => x.style);
    const noFc = cov.filter((x) => !x.has_fc).map((x) => x.style);
    if (m.blocks.length && Object.keys(m.po).length && noPo.length) {
      warn.push(`${noPo.length} of ${cov.length} line-plan styles have no PO data in the MC files (PO row will be empty): ${noPo.join(', ')}`);
    }
    if (m.blocks.length && Object.keys(m.fc).length && noFc.length) {
      warn.push(`${noFc.length} of ${cov.length} line-plan styles are not in the Forecast file (FC row will be empty): ${noFc.join(', ')}`);
    }
    // ignored styles (present in a file but not in the line plan)
    const ign = { forecast: null, mc: [] };
    if (m.blocks.length) {
      for (const u of ups) {
        if (u.kind === 'forecast') {
          const rows = await c.all('SELECT style, SUM(qty) q FROM fc_weekly WHERE upload_id=? GROUP BY style', [u.id]);
          const ex = rows.filter((r) => !known.has(r.style)).map((r) => ({ style: r.style, qty: pyRound(r.q) }));
          ign.forecast = { file: u.filename, count: ex.length, styles: ex.sort((a, b) => cmpStr(a.style, b.style)) };
        } else if (u.kind === 'po' || u.kind === 'oe') {
          const rows = await c.all('SELECT style, SUM(qty) q FROM po_lines WHERE upload_id=? GROUP BY style', [u.id]);
          const ex = rows.filter((r) => !known.has(r.style)).map((r) => ({ style: r.style, qty: pyRound(r.q) }));
          ign.mc.push({ file: u.filename, format: u.format, count: ex.length, styles: ex.sort((a, b) => cmpStr(a.style, b.style)) });
        }
      }
      // ---- month columns (Sep / Oct / Nov ...) and the unit rule
      if (m.pre_mode === 'mc') {
        const tot = {};
        for (const blk of m.blocks) {
          for (const [k, q] of Object.entries(m.pre_of(blk.style, m.block_unit(blk)))) tot[k] = (tot[k] || 0) + q;
        }
        if (Object.keys(tot).length) {
          warn.push(`Month columns are filled from the MC files (PO dated before ${m.w0}): `
            + Object.keys(tot).sort(cmpStr).filter((k) => m.pre_months.includes(k))
              .map((k) => `${m.pre_labels[m.pre_months.indexOf(k)]} ${fmtInt(tot[k])}`).join('; ') + ' pcs.');
        }
      } else if (m.pre_mode === 'blank') {
        const bs = m.before_start();
        if (Object.keys(bs).length) {
          warn.push(`Month columns are left blank. ${Object.keys(bs).length} styles have PO quantity dated before ${m.w0} `
            + `(${fmtInt(Object.values(bs).reduce((a, x) => a + x, 0))} pcs in total) that is NOT in the file: ${Object.keys(bs).sort(cmpStr).join(', ')}`);
        }
      }
      const confs = [...m.po_conf.values()].sort((a, b) => cmpStr(a.style, b.style) || cmpStr(a.unit || '', b.unit || ''));
      for (const cf of confs) {
        if (known.has(cf.style)) {
          warn.push(`Style ${cf.style} (unit ${cf.unit || '?'}) is in two MC files: '${cf.old_file}' (${fmtInt(cf.old_qty)}) and '${cf.new_file}' (${fmtInt(cf.new_qty)}). `
            + `Quantities are NOT added - the newer file '${cf.new_file}' is used for the weekly columns and the month columns `
            + 'of this style are left blank. Please check.');
        }
      }
      for (const blk of m.blocks) {
        const un = m.block_unit(blk);
        const used = new Set(m._units_for(blk.style, un));
        const other = Object.entries(m.po_u[blk.style] || {}).filter(([u]) => !used.has(u))
          .map(([u, v]) => [u, Object.values(v).reduce((a, x) => a + x, 0)]);
        if (other.length) {
          warn.push(`Style ${blk.style}: the Weekly plan block is unit ${un}, but the MC file also has it in unit `
            + other.map(([u, q]) => `${u || '?'} (${fmtInt(q)} pcs)`).join(', ')
            + '. Those quantities are not used in this block.');
        }
      }
      for (const u of ups) {
        if (u.kind === 'po') {
          const sk = [u.detail.skipped_no_date || 0, u.detail.skipped_no_qty || 0];
          if (sk[0] || sk[1]) {
            warn.push(`${u.filename}: ${sk[0]} row(s) ignored because FTY EHD is missing and ${sk[1]} row(s) because TOTAL QTY is missing `
              + '(a row is used only when STYLE, TOTAL QTY and FTY EHD are all there).');
          }
        }
      }
    }
    // ---- Selection Qty / PCD messages
    if (m.blocks.length && !m.has_selection) {
      warn.push('No Selection Qty / PCD file uploaded yet. Selection Qty, PCD stay blank and Sel GAP shows total PO + FC.');
    } else if (m.blocks.length) {
      const rep = m.selection_report();
      const f = fmtInt;
      for (const x of rep.unit_mismatch) {
        warn.push(`Style ${x.style}: the Selection sheet has it under unit `
          + Object.entries(x.sheet_units).map(([u, q]) => `${u} (${f(q)})`).join(' and ')
          + `, but the Weekly plan block is unit ${x.plan_unit}. Selection Qty and PCD are left blank.`);
      }
      for (const x of rep.two_units) {
        const others = Object.entries(x.units).filter(([u]) => u !== x.block_unit);
        warn.push(`Style ${x.style} is in two units (${Object.entries(x.units).map(([u, q]) => `${u}: ${f(q)}`).join('; ')}). `
          + `The block is unit ${x.block_unit}, so only ${f(x.units[x.block_unit])} was used. `
          + others.map(([u, q]) => `${f(q)} (unit ${u})`).join('; ')
          + ' was not used. Sel GAP uses the PO and FC of this block only. Please check.');
      }
      for (const x of rep.pcd_conflict) {
        warn.push(`Style ${x.style} unit ${x.unit} has different PCD dates (${x.dates.join(', ')}). PCD is left blank - please check.`);
      }
      if (rep.no_match.length) {
        warn.push(`${rep.no_match.length} line-plan styles have no Selection Qty in the Selection file (Selection Qty and PCD left blank): `
          + rep.no_match.map((x) => `${x.style} (unit ${x.unit})`).join(', '));
      }
      if (rep.no_pcd.length) {
        warn.push('Selection Qty found but no PCD date for: ' + rep.no_pcd.map((x) => `${x.style} (unit ${x.unit})`).join(', '));
      }
      if (rep.not_in_plan.length) {
        warn.push('Styles in the Selection file but not in the Weekly plan (ignored): '
          + rep.not_in_plan.map((x) => `${x.style} (unit ${x.unit})`).join(', '));
      }
    }
    if (m.blocks.length && !m.blocks.some((b) => b.merchant)) {
      warn.push('No merchants found in the Merchant master (tab 4).');
    } else {
      const nm = m.blocks.filter((b) => !b.merchant).map((b) => b.style);
      if (nm.length) warn.push(`${nm.length} styles have no Merchant in the master data (cell stays blank): ${nm.join(', ')}`);
    }
    res.json({
      uploads: ups, settings: m.s, first_week: m.w0, last_week: m.last, fc_week: m.fc_week, pre_mode: m.pre_mode,
      n_weeks: m.n, coverage: cov, warnings: warn, ignored: ign,
    });
  });
});

// ------------------------------------------------------------------ uploads
app.delete('/api/uploads/:uid', async (req, res) => {
  const uid = parseInt(req.params.uid, 10);
  await db.connect(async (c) => {
    const row = await c.one('SELECT kind FROM uploads WHERE id=?', [uid]);
    if (!row) return err(res, 'Not found', 404);
    if (row.kind === 'plan') await c.run('DELETE FROM plan_blocks WHERE upload_id=?', [uid]);
    await c.run('DELETE FROM uploads WHERE id=?', [uid]);
    return res.json({ ok: true });
  });
});

// ------------------------------------------------------------------ settings
app.post('/api/settings', async (req, res) => {
  const data = req.body || {};
  const ints = new Set(['lag_weeks', 'n_weeks', 'include_oe', 'start_offset_weeks', 'month_rule_day']);
  const allowed = new Set([...ints, 'pre_mode', 'start_monday']);
  await db.connect(async (c) => {
    for (const [k, v] of Object.entries(data)) {
      if (!allowed.has(k)) continue;
      if (k === 'pre_mode' && v !== 'blank' && v !== 'mc') return err(res, 'pre_mode must be blank or mc');
      if (k === 'start_monday' && v) {
        if (!validIso(v)) return err(res, `Invalid isoformat string: '${v}'`);
        if (weekday(v) !== 0) return err(res, 'First week must be a Monday');
      }
      let val = v;
      if (v !== '') {
        if (ints.has(k)) {
          try { val = pyInt(v); } catch (e) { return err(res, e.message); }
        } else {
          val = String(v);
        }
      }
      await db.setSetting(c, k, val);
    }
    return res.json(await db.getSettings(c));
  });
});

// ------------------------------------------------------------------ blocks
app.get('/api/blocks/:style', async (req, res) => {
  await db.connect(async (c) => {
    const inc = req.query.include_oe !== undefined && req.query.include_oe !== '' ? parseInt(req.query.include_oe, 10) : null;
    const m = await Model.create(c, Number.isNaN(inc) ? null : inc, req.query.pre_mode || null);
    const b = m.blocks.find((x) => x.style === req.params.style);
    if (!b) return err(res, 'Style not in plan', 404);
    const d = m.compute(b);
    d.weeks = m.weeks;
    d.fc_extra_weeks = m.fc_extra_weeks;
    d.block = { style: b.style, style_label: b.style_label, group_name: b.group_name, merchant: b.merchant };
    d.block.selection_qty = d.selection;
    d.block.pcd = d.pcd;
    return res.json(d);
  });
});

app.put('/api/blocks/:style', async (req, res) => {
  const data = req.body || {};
  await db.connect(async (c) => {
    if (!(await c.one('SELECT 1 FROM plan_blocks WHERE style=?', [req.params.style]))) return err(res, 'Style not in plan', 404);
    for (const k of ['selection_qty', 'stock', 'production']) {
      if (k in data) {
        const v = data[k];
        let val = null;
        if (v !== '' && v !== null) {
          val = Number(v);
          if (Number.isNaN(val)) return err(res, `could not convert string to float: '${v}'`);
        }
        await c.run(`UPDATE plan_blocks SET ${k}=? WHERE style=?`, [val, req.params.style]);
      }
    }
    if ('pcd' in data) {
      const v = data.pcd || null;
      if (v && !validIso(v)) return err(res, `Invalid isoformat string: '${v}'`);
      await c.run('UPDATE plan_blocks SET pcd=? WHERE style=?', [v, req.params.style]);
    }
    return res.json({ ok: true });
  });
});

// ------------------------------------------------------------------ adjustments
app.get('/api/adjustments', async (req, res) => {
  await db.connect(async (c) => res.json(await c.all('SELECT * FROM adjustments ORDER BY id DESC')));
});

app.post('/api/adjustments', async (req, res) => {
  const data = req.body || {};
  await db.connect(async (c) => {
    try {
      const style = String(data.style === undefined || data.style === null ? '' : data.style).trim();
      if (data.date === undefined) throw new Error("'date'");
      if (!validIso(data.date)) throw new Error(`Invalid isoformat string: '${data.date}'`);
      if (data.delta === undefined) throw new Error("'delta'");
      const delta = typeof data.delta === 'number' ? data.delta : (String(data.delta).trim() === '' ? NaN : Number(data.delta));
      if (Number.isNaN(delta)) throw new Error(`could not convert string to float: '${data.delta}'`);
      const mon = addDays(data.date, -weekday(data.date));
      await c.run('INSERT INTO adjustments(style, monday, delta, note) VALUES(?,?,?,?)', [style, mon, delta, data.note || '']);
      return res.json({ ok: true, monday: mon });
    } catch (e) {
      return err(res, `Please give style, a valid date and a number. (${e.message})`);
    }
  });
});

app.delete('/api/adjustments/:aid', async (req, res) => {
  await db.connect(async (c) => {
    await c.run('DELETE FROM adjustments WHERE id=?', [parseInt(req.params.aid, 10)]);
    return res.json({ ok: true });
  });
});

// ------------------------------------------------------------------ download
app.get('/api/download', async (req, res) => {
  await db.connect(async (c) => {
    try {
      const inc = req.query.include_oe !== undefined && req.query.include_oe !== '' ? parseInt(req.query.include_oe, 10) : null;
      const { buffer, info } = await buildWorkbook(c, Number.isNaN(inc) ? null : inc, req.query.pre_mode || null);
      const name = `Stimulation_File-SS27_Week-${info.fc_week || 'NA'}.xlsx`;
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
      return res.send(Buffer.from(buffer));
    } catch (e) {
      if (e instanceof UserError) return err(res, e.message);
      throw e;
    }
  });
});

// ------------------------------------------------------------------ merchants
app.get('/api/merchants', async (req, res) => {
  const m = await db.getMerchants();
  res.json(Object.entries(m).map(([style, merchant]) => ({ style, merchant })));
});

app.post('/api/merchants', async (req, res) => {
  const data = req.body || {};
  const style = normStyle(String(data.style === undefined || data.style === null ? '' : data.style).trim());
  const merchant = String(data.merchant === undefined || data.merchant === null ? '' : data.merchant).trim();
  if (!style || !merchant) return err(res, 'Please give a style number (5-7 digits) and a merchant name.');
  await db.setMerchant(style, merchant);
  return res.json({ ok: true, style });
});

app.delete('/api/merchants/:style', async (req, res) => {
  await db.delMerchant(req.params.style);
  res.json({ ok: true });
});

// ------------------------------------------------------------------ reset
app.post('/api/reset', async (req, res) => {
  await db.connect(async (c) => {
    for (const t of ['uploads', 'plan_rows', 'plan_blocks', 'adjustments', 'settings', 'prev_po', 'po_lines', 'fc_weekly', 'plan_qty']) {
      await c.run(`DELETE FROM ${t}`);
    }
    return res.json({ ok: true });
  });
});

// ------------------------------------------------------------------ Angular build (optional)
const DIST = process.env.FRONTEND_DIST || path.join(__dirname, '..', '..', 'frontend', 'dist', 'frontend', 'browser');
if (fs.existsSync(path.join(DIST, 'index.html'))) {
  app.use(express.static(DIST));
  app.get(/^\/(?!api\/).*/, (req, res) => res.sendFile(path.join(DIST, 'index.html')));
} else {
  app.get('/', (req, res) => res.type('text').send(
    'Stimulation File Builder - API is running.\nStart the Angular app (cd frontend && npm start -> http://localhost:4200)\n'
    + 'or build it (cd frontend && npm run build) and reload this page.\n'));
}

// ------------------------------------------------------------------ errors
// eslint-disable-next-line no-unused-vars
app.use((e, req, res, next) => {
  console.error(e);
  if (res.headersSent) return;
  res.status(e.status || 500).json({ error: e.message || 'Server error' });
});

async function start() {
  await db.initDatabase();      // creates database + tables when missing, seeds the merchants
  await db.wipeWork();          // nothing from earlier runs is kept, except the Merchant master
  const port = Number(process.env.PORT || 5000);
  const host = process.env.HOST || '127.0.0.1';
  return new Promise((resolve) => {
    const server = app.listen(port, host, () => {
      console.log(`Stimulation File Builder backend: http://${host}:${port}  (database ${db.config.database} @ ${db.config.host}:${db.config.port})`);
      resolve(server);
    });
  });
}

if (require.main === module) {
  start().catch((e) => {
    console.error('Could not start:', e.message);
    process.exit(1);
  });
}

module.exports = { app, start };
