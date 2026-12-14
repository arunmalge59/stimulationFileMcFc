'use strict';
/** Quick tests of the business rules (port of tests/test_logic.py):  npm test */
const test = require('node:test');
const assert = require('node:assert/strict');
const { db, fresh } = require('./helpers');
const { mondayOf, addDays, isoWeekMonday, normStyle, unitOf, toNum, pyRound } = require('../src/util');
const { Model } = require('../src/engine');

test.after(() => db.closePool());

test('monday rule: every date is shown as the Monday of its week', () => {
  const mon = '2026-11-09';
  for (let i = 0; i < 7; i++) assert.equal(mondayOf(addDays(mon, i)), mon);
  assert.equal(mondayOf('2026-11-16'), '2026-11-16');
});

test('forecast week -> Monday', () => {
  assert.equal(isoWeekMonday(45, 2026), '2026-11-02');
  assert.equal(isoWeekMonday(47, 2026), '2026-11-16');
  assert.equal(isoWeekMonday(1, 2027), '2027-01-04');
  assert.throws(() => isoWeekMonday(53, 2027));
});

test('style cleaning', () => {
  assert.equal(normStyle(123696), '123696');
  assert.equal(normStyle(123696.0), '123696');
  assert.equal(normStyle('00341568'), '341568');
  assert.equal(normStyle('123696-D - TRAVEL 100 WARM'), '123696');
  assert.equal(normStyle('BLANK'), null);
  assert.equal(normStyle(null), null);
});

test('unit normalisation', () => {
  for (const [v, e] of [['25', '25'], [25, '25'], [25.0, '25'], ['U25', '25'], ['UNIT-25', '25'], ['UNIT-43 P1', '43'],
    ['UNIT-43 P2', '43'], ['UNIT-193 (49)', '49'], [null, null], ['UNIT', null]]) assert.equal(unitOf(v), e, String(v));
});

test('number / rounding helpers behave like python', () => {
  assert.equal(toNum('1,234.5'), 1234.5);
  assert.equal(toNum(''), null);
  assert.equal(toNum(true), null);
  assert.equal(toNum(new Date()), null);
  assert.equal(pyRound(2.5), 2);
  assert.equal(pyRound(3.5), 4);
  assert.equal(pyRound(-2.5), -2);
});

test('block formulas', async () => {
  await fresh();
  await db.connect(async (c) => {
    await c.run("INSERT INTO uploads(id,kind,format,filename,detail) VALUES(1,'forecast','Forecast','f','{\"fc_week\":45,\"first_monday\":\"2026-11-02\"}')");
    await c.run("INSERT INTO uploads(id,kind,format,filename,detail) VALUES(2,'po','x','p','{}')");
    await c.run("INSERT INTO plan_rows(id,seq,group_name,is_total) VALUES(1,0,'U',0)");
    for (const [w, q] of [['2026-11-16', 100], ['2026-11-23', 100], ['2026-11-30', 100], ['2026-12-07', 100]]) {
      await c.run('INSERT INTO plan_qty(plan_row_id,monday,qty) VALUES(1,?,?)', [w, q]);
    }
    await c.run("INSERT INTO plan_blocks(style,seq,group_name,style_label,selection_qty,production,plan_row_ids) VALUES('111111',0,'U','111111',1000,50,'[1]')");
    // PO: one Monday before the first column (Nov), one inside, one after the last column
    for (const [ehd, mon, q] of [['2026-11-10', '2026-11-09', 30], ['2026-11-18', '2026-11-16', 10], ['2027-12-14', '2027-12-13', 5]]) {
      await c.run("INSERT INTO po_lines(upload_id,style,ehd,monday,qty,unit) VALUES(2,'111111',?,?,?,'U')", [ehd, mon, q]);
    }
    const m = await Model.create(c, null, 'mc');
    assert.equal(m.w0, '2026-11-16'); // forecast week 45 + 2 weeks
    const d = m.compute(m.blocks[0]);
    assert.equal(d.pre[d.pre.length - 1], 30); // Nov column = POs dated before the first week
    assert.equal(d.po[0], 10);
    assert.deepEqual(d.cum.slice(0, 2), [150, 250]); // first week = plan + Production, then running total
    assert.equal(d.ttl[0], 40); // Nov 30 + week 10
    assert.equal(d.diff[0], 50 - 40); // first two weeks use Production as the opening balance
    assert.equal(d.diff[2], d.cum[0] - d.ttl[2]); // 2-week lag
    assert.equal(d.over_labels[0], 'Dec(2027)'); // compact month bucket
    assert.equal(d.over[0], 5);
  });
});

test('month columns: calendar months and units', async () => {
  await fresh();
  await db.connect(async (c) => {
    await c.run("INSERT INTO uploads(id,kind,format,filename,detail) VALUES(1,'forecast','Forecast','f','{\"fc_week\":47,\"first_monday\":\"2026-11-09\"}')");
    await c.run("INSERT INTO uploads(id,kind,format,filename,detail) VALUES(2,'po','x','p','{}')");
    await c.run("INSERT INTO plan_rows(id,seq,group_name,is_total) VALUES(1,0,'UNIT-43 P1',0)");
    await c.run("INSERT INTO plan_qty(plan_row_id,monday,qty) VALUES(1,'2026-11-23',100)");
    await c.run("INSERT INTO plan_blocks(style,seq,group_name,style_label,plan_row_ids) VALUES('111111',0,'UNIT-43 P1','111111','[1]')");
    const rows = [['2026-09-30', 5, '43'], ['2026-10-01', 7, '43'], ['2026-10-31', 3, '43'], ['2026-11-01', 11, '43'],
      ['2026-11-22', 13, '43'], ['2026-11-23', 17, '43'], ['2026-10-15', 999, '37']]; // last one: other unit
    for (const [ehd, q, u] of rows) {
      await c.run("INSERT INTO po_lines(upload_id,style,ehd,monday,qty,unit) VALUES(2,'111111',?,?,?,?)", [ehd, ehd, q, u]);
    }
    const m = await Model.create(c, null, 'mc');
    assert.equal(m.w0, '2026-11-23');
    let d = m.compute(m.blocks[0]);
    const got = Object.fromEntries(m.pre_labels.map((l, i) => [l, d.pre[i]]));
    assert.deepEqual(got, { Sep: 5, Oct: 10, Nov: 24 }); // 1-31 Oct = 10, 1-22 Nov = 24; unit 37 not mixed in
    assert.equal(d.po[0], 17); // 23-Nov goes to the weekly column
    await c.run("INSERT INTO po_conflicts(upload_id,style,unit,old_file,new_file,old_qty,new_qty) VALUES(2,'111111','43','a','b',1,2)");
    const m2 = await Model.create(c, null, 'mc');
    d = m2.compute(m2.blocks[0]);
    assert.ok(d.pre.every((v) => v === null)); // same unit + style in two files: month cells blank
  });
});
