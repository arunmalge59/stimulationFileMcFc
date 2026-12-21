'use strict';
/** Selection Qty / PCD (Unit + Style) and Sel GAP (port of tests/test_selection.py) */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const ExcelJS = require('exceljs');
const { db, fresh } = require('./helpers');
const { Model } = require('../src/engine');
const { buildWorkbook } = require('../src/generator');
const { parseSelection } = require('../src/parsers');

test.after(() => db.closePool());

async function setup(c) {
  await fresh();
  await c.run("INSERT INTO uploads(id,kind,format,filename,detail) VALUES(1,'plan','x','p','{\"first_week\":\"2026-11-23\",\"n_weeks\":4}')");
  await c.run("INSERT INTO uploads(id,kind,format,filename,detail) VALUES(2,'po','x','po','{}')");
  await c.run("INSERT INTO uploads(id,kind,format,filename,detail) VALUES(3,'selection','x','sel','{}')");
  await c.run("INSERT INTO uploads(id,kind,format,filename,detail) VALUES(4,'forecast','Forecast','f','{\"fc_week\":47,\"first_monday\":\"2026-11-16\"}')");
}
const block = (c, style, group, seq = 0) => c.run("INSERT INTO plan_blocks(style,seq,group_name,style_label,plan_row_ids) VALUES(?,?,?,?,'[]')", [style, seq, group, style]);
const sel = (c, unit, style, qty, pcd = null, stock = null) => c.run(
  'INSERT INTO selection(upload_id,unit,style,qty,pcd,stock) VALUES(3,?,?,?,?,?)',
  [unit, style, qty, pcd, stock],
);

async function selectionFile(stockCol, headerRow = 2, stockHeader = 'STOCK', extraBefore = false) {
  const file = path.join(
    os.tmpdir(),
    `selection-stock-${process.pid}-${Date.now()}-${stockCol}-${stockHeader.replace(/\s/g, '')}-${extraBefore}.xlsx`,
  );
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('19th Nov');
  const headers = { 1: 'UNIT', 2: 'FG IMAN CODE', 3: 'FINAL SELECTION QTY', 4: 'PCD' };
  for (const [col, value] of Object.entries(headers)) ws.getRow(headerRow).getCell(Number(col)).value = value;
  if (extraBefore) ws.getRow(headerRow).getCell(stockCol - 1).value = 'EXTRA';
  ws.getRow(headerRow).getCell(stockCol).value = stockHeader;
  ws.getRow(headerRow + 1).getCell(1).value = 37;
  ws.getRow(headerRow + 1).getCell(2).value = '359372';
  ws.getRow(headerRow + 1).getCell(3).value = 18766;
  ws.getRow(headerRow + 1).getCell(4).value = new Date('2026-11-19T00:00:00Z');
  ws.getRow(headerRow + 1).getCell(stockCol).value = 18766;
  await wb.xlsx.writeFile(file);
  return file;
}

test('Selection STOCK header moves without a fixed column', async () => {
  const files = [];
  try {
    for (const [stockCol, stockHeader, extraBefore] of [
      [43, 'STOCK', false],
      [46, 'STOCK', false],
      [46, 'STOCK QTY', true],
    ]) {
      const file = await selectionFile(stockCol, 4, stockHeader, extraBefore);
      files.push(file);
      const parsed = await parseSelection(file);
      assert.equal(parsed.rows[0].stock, 18766);
    }
  } finally {
    await Promise.all(files.map((file) => fs.unlink(file)));
  }
});

test('missing Selection STOCK header warns once and leaves Stock empty', async () => {
  const file = path.join(os.tmpdir(), `selection-no-stock-${process.pid}-${Date.now()}.xlsx`);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('19th Nov');
  ws.getRow(2).values = ['UNIT', 'FG IMAN CODE', 'FINAL SELECTION QTY', 'PCD'];
  ws.getRow(3).values = [37, '359372', 18766, new Date('2026-11-19T00:00:00Z')];
  await wb.xlsx.writeFile(file);
  const warn = console.warn;
  const warnings = [];
  console.warn = (...args) => warnings.push(args);
  try {
    const parsed = await parseSelection(file);
    assert.equal(parsed.rows[0].stock, null);
    assert.equal(warnings.length, 1);
  } finally {
    console.warn = warn;
    await fs.unlink(file);
  }
});

test('old Selection table gains Stock without losing rows', () => db.connect(async (c) => {
  await fresh();
  await c.run('ALTER TABLE selection DROP COLUMN stock');
  await c.run("INSERT INTO uploads(id,kind,format,filename,detail) VALUES(3,'selection','x','sel','{}')");
  await c.run('INSERT INTO selection(upload_id,unit,style,qty,pcd,src_row) VALUES(3,\'37\',\'359372\',18766,NULL,3)');
  await db.initDatabase();
  const columns = await c.all('SHOW COLUMNS FROM selection');
  assert.ok(columns.some((x) => x.Field === 'stock'));
  const row = await c.one('SELECT stock FROM selection WHERE style=\'359372\'');
  assert.equal(row.stock, null);
}));

test('Selection Qty and Stock are summed across units', () => db.connect(async (c) => {
  await setup(c);
  await block(c, '116954', 'UNIT-37'); await block(c, '308169', 'UNIT-25', 1);
  await sel(c, '37', '116954', 100, '2026-10-15', 10);
  await sel(c, '37', '116954', 38, '2026-10-15', 5);
  await sel(c, '49', '116954', 1000, '2026-10-15', 100);
  await sel(c, '25', '308169', 5, '2026-12-01', 2);
  const m = await Model.create(c);
  const b = Object.fromEntries(m.blocks.map((x) => [x.style, x]));
  assert.deepEqual(m.selection_of(b['116954']), [1138, '2026-10-15', 115]);
  assert.deepEqual(m.selection_of(b['308169']), [5, '2026-12-01', 2]);
  assert.deepEqual(m.selection_report().no_match, []);
}));

test('Selection unit differs from the Line Plan unit and missing styles', () => db.connect(async (c) => {
  await setup(c);
  await block(c, '348014', 'UNIT-25'); await block(c, '311957', 'UNIT-25', 1);
  await sel(c, '37', '348014', 19212, '2026-10-01', 0); await sel(c, '25', '999999', 1);
  const m = await Model.create(c);
  assert.deepEqual(m.selection_of(m.blocks[0]), [19212, '2026-10-01', null]);
  const rep = m.selection_report();
  assert.deepEqual(rep.no_match, [{ style: '311957' }]);
  assert.deepEqual(rep.not_in_plan.map((x) => x.style), ['999999']);
  assert.deepEqual(m.selection_of(m.blocks[1]), [null, null, null]);
}));

test('PCD conflict leaves PCD blank', () => db.connect(async (c) => {
  await setup(c);
  await block(c, '100997', 'UNIT-43 P1');
  await sel(c, '43', '100997', 10, '2026-10-01'); await sel(c, '37', '100997', 5, '2026-10-09');
  const m = await Model.create(c);
  assert.deepEqual(m.selection_of(m.blocks[0]), [15, null, null]);
  assert.deepEqual(m.selection_report().pcd_conflict[0].dates, [
    { date: '2026-10-01', units: ['43'] },
    { date: '2026-10-09', units: ['37'] },
  ]);
}));

test('Sel GAP value; blank Selection Qty counts as 0', () => db.connect(async (c) => {
  await setup(c);
  await block(c, '111111', 'UNIT-25'); await block(c, '222222', 'UNIT-25', 1);
  for (const st of ['111111', '222222']) {
    await c.run("INSERT INTO po_lines(upload_id,style,ehd,monday,qty) VALUES(2,?,'2026-11-25','2026-11-23',100)", [st]);
    await c.run("INSERT INTO fc_weekly(upload_id,style,monday,qty) VALUES(4,?,'2026-11-30',40)", [st]);
  }
  await c.run("INSERT INTO po_lines(upload_id,style,ehd,monday,qty,unit) VALUES(2,'111111','2026-11-25','2026-11-23',60,'37')");
  await c.run("INSERT INTO po_lines(upload_id,style,ehd,monday,qty,unit) VALUES(2,'111111','2026-11-25','2026-11-23',30,'49')");
  await sel(c, '25', '111111', 500);
  await sel(c, '37', '111111', 200);
  const m = await Model.create(c);
  const d = Object.fromEntries(m.blocks.map((x) => [x.style, m.compute(x)]));
  assert.equal(d['111111'].selection, 700);
  assert.equal(d['111111'].sel_gap, 230 - 700);
  assert.equal(d['222222'].sel_gap, 140); // blank Selection Qty counts as 0: total PO + FC
}));

test('dynamic FC columns include the last forecast week in totals and Sel GAP', () => db.connect(async (c) => {
  await setup(c);
  await block(c, '111111', 'UNIT-25');
  await c.run("UPDATE uploads SET detail=? WHERE id=4", [
    '{"fc_week":47,"first_monday":"2026-11-16","weeks":"2026-11-16 .. 2027-01-04"}',
  ]);
  await c.run("INSERT INTO fc_weekly(upload_id,style,monday,qty) VALUES(4,'111111','2027-01-04',77)");
  await sel(c, '25', '111111', 10);
  const m = await Model.create(c);
  assert.equal(m.fc_extra, 3);
  assert.equal(m.fc_extra_weeks[2], '2027-01-04');
  const d = m.compute(m.blocks[0]);
  assert.equal(d.fc_extra[2], 77);
  assert.equal(d.total_po_fc, 77);
  assert.equal(d.sel_gap, 67);

  const { buffer } = await buildWorkbook(c);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const ws = wb.worksheets[0];
  const lastCol = m.first_col + m.n - 1 + m.fc_extra;
  const lastLetter = ws.getColumn(lastCol).letter;
  assert.equal(ws.getCell(5, lastCol).value, 77);
  assert.equal(ws.getCell(3, 9).value.formula, `SUM(L4:${lastLetter}4)+SUM(L5:${lastLetter}5)-G3`);
  assert.equal(ws.getCell(1, lastCol).fill.type, 'pattern');
  assert.ok(ws.getCell(1, lastCol).border.bottom);
}));

test('dynamic FC count handles long, short, exact, auto and manual values', () => db.connect(async (c) => {
  await setup(c);
  await block(c, '111111', 'UNIT-25');
  assert.equal(db.DEFAULT_SETTINGS.fc_extra_weeks, 0);

  const setWeeks = async (weeks) => {
    await c.run("UPDATE uploads SET detail=? WHERE id=4", [
      JSON.stringify({ fc_week: 47, first_monday: '2026-11-16', weeks }),
    ]);
  };
  const extra = async () => (await Model.create(c)).fc_extra;

  await setWeeks('2026-11-16 .. 2027-02-22');
  assert.equal(await extra(), 10); // longer than the old fixed 7
  await setWeeks('2026-11-16 .. 2026-12-21');
  assert.equal(await extra(), 1); // short forecast
  await setWeeks('2026-11-16 .. 2026-12-14');
  assert.equal(await extra(), 0); // exact last plan week

  await setWeeks('2026-11-16 .. 2027-02-22');
  for (const value of ['', 0, 'auto']) {
    await db.setSetting(c, 'fc_extra_weeks', value);
    assert.equal(await extra(), 10);
  }
  await db.setSetting(c, 'fc_extra_weeks', 2);
  assert.equal(await extra(), 2);
  await db.setSetting(c, 'fc_extra_weeks', 7);
  assert.equal(await extra(), 10); // legacy saved 7 is reset to auto
}));

test('workbook cells and blanks', () => db.connect(async (c) => {
  await setup(c);
  await block(c, '111111', 'UNIT-25');
  await c.run("INSERT INTO po_lines(upload_id,style,ehd,monday,qty) VALUES(2,'111111','2026-11-25','2026-11-23',100)");
  await c.run("INSERT INTO fc_weekly(upload_id,style,monday,qty) VALUES(4,'111111','2026-11-30',40)");
  await c.run("INSERT INTO fc_weekly(upload_id,style,monday,qty) VALUES(4,'111111','2026-11-16',999)"); // before first column: not used
  await sel(c, '25', '111111', 500, '2026-12-25', 250);
  const { buffer } = await buildWorkbook(c);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const ws = wb.worksheets[0];
  const v = (r, col) => { const x = ws.getCell(r, col).value; return x === undefined ? null : x; };
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((k) => v(2 + k, 6)), ['Total Plan', 'Cumulative', 'PO received', 'FC WK  47', 'G.TTL', 'Difference']);
  assert.equal(v(3, 7), 500);
  assert.equal(v(3, 8).toISOString().slice(0, 10), '2026-12-25');
  assert.equal(v(3, 10), 250);
  const f = v(3, 9).formula;
  assert.ok(f.startsWith('SUM(L4:') && f.includes('-G3'), f);
  assert.equal(v(4, 14), 100); // PO 23-Nov
  assert.equal(v(5, 15), 40); // FC 30-Nov
  for (let k = 0; k < 6; k++) for (const col of [11, 12, 13]) assert.equal(v(2 + k, col), null); // Production, Oct, Nov blank
  for (const k of [0, 4, 5]) for (let col = 7; col < 60; col++) assert.equal(v(2 + k, col), null); // Total Plan, G.TTL, Difference empty
}));

test('workbook monthly PO labels include month and year', () => db.connect(async (c) => {
  await setup(c);
  await block(c, '111111', 'UNIT-25');
  const rows = [
    ['2026-04-15', '2026-04-13', 10],
    ['2026-09-15', '2026-09-14', 20],
    ['2026-10-15', '2026-10-12', 30],
    ['2026-11-25', '2026-11-23', 70],
    ['2026-12-23', '2026-12-21', 40],
    ['2027-01-06', '2027-01-04', 50],
    ['2027-02-03', '2027-02-01', 60],
  ];
  for (const [ehd, monday, qty] of rows) {
    await c.run("INSERT INTO po_lines(upload_id,style,ehd,monday,qty) VALUES(2,'111111',?,?,?)", [ehd, monday, qty]);
  }
  const { buffer } = await buildWorkbook(c, null, 'mc');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const ws = wb.worksheets[0];
  const v = (r, col) => ws.getCell(r, col).value;

  assert.deepEqual([12, 13, 14].map((col) => v(1, col)), ['Apr-26', 'Sep-26', 'Oct-26']);
  assert.equal(v(1, 15).toISOString().slice(0, 10), '2026-11-23'); // weekly header unchanged
  assert.deepEqual([19, 20, 21].map((col) => v(3, col)), ['Dec-26', 'Jan-27', 'Feb-27']);
  assert.deepEqual([12, 13, 14, 15, 19, 20, 21].map((col) => v(4, col)), [10, 20, 30, 70, 40, 50, 60]);
}));
