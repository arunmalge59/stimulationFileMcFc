'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const ExcelJS = require('exceljs');
const { parsePo, parseOe, parseForecast, parseLineplan, parseSelection } = require('../src/parsers');

async function writeWorkbook(name, make) {
  const file = path.join(os.tmpdir(), `${name}-${process.pid}-${Date.now()}.xlsx`);
  const wb = new ExcelJS.Workbook();
  make(wb);
  await wb.xlsx.writeFile(file);
  return file;
}

test('parser metadata exposes actual sheets and headers', async () => {
  const files = [];
  try {
    const po = await writeWorkbook('po-metadata', (wb) => {
      const ws = wb.addWorksheet('PO Sheet');
      ws.addRow(['STYLE', 'TOTAL QTY', 'FTY EHD', 'UNIT']);
      ws.addRow(['123696', 10, new Date('2026-11-23T00:00:00Z'), 'UNIT-37']);
    });
    files.push(po);
    const poParsed = await parsePo(po);
    assert.equal(poParsed.detail.sheet, 'PO Sheet');
    assert.deepEqual(poParsed.detail.headers_used, {
      style: 'STYLE', date: 'FTY EHD', qty: 'TOTAL QTY', unit: 'UNIT',
    });

    const oe = await writeWorkbook('oe-metadata', (wb) => {
      const ws = wb.addWorksheet('OE Sheet');
      ws.addRow(['IMAN CODE', 'ORDERED QTY', 'EHD - SUPPLIER HANDOVER DATE', 'SUB-STATUS']);
      ws.addRow(['123696', 10, new Date('2026-11-23T00:00:00Z'), 'CONFIRMED']);
    });
    files.push(oe);
    const oeParsed = await parseOe(oe);
    assert.equal(oeParsed.detail.sheet, 'OE Sheet');
    assert.deepEqual(oeParsed.detail.headers_used, {
      style: 'IMAN CODE',
      qty: 'ORDERED QTY',
      dates: ['EHD - SUPPLIER HANDOVER DATE'],
      status: 'SUB-STATUS',
    });

    const forecast = await writeWorkbook('forecast-metadata', (wb) => {
      const ws = wb.addWorksheet('Week 45');
      ws.addRow(['CC', 'KEY FIGURES', 45.2026, 46.2026]);
      ws.addRow(['123696', 'PLANNED DO (EHD)', 10, 20]);
    });
    files.push(forecast);
    const forecastParsed = await parseForecast(forecast, { week: 45 });
    assert.equal(forecastParsed.detail.sheet, 'Week 45');
    assert.deepEqual(forecastParsed.detail.headers_used, {
      style: 'CC',
      key_figures: 'KEY FIGURES',
      week_columns: ['45.2026', '46.2026'],
    });

    const plan = await writeWorkbook('plan-metadata', (wb) => {
      const ws = wb.addWorksheet('WEEKLYPLAN');
      ws.addRow([
        'Group', 'Row name', 'Order description', 'Customer', 'Production start',
        new Date('2026-11-23T00:00:00Z'), new Date('2026-11-30T00:00:00Z'),
      ]);
      ws.addRow(['UNIT-37', 'STYLE', '123696', 'Customer', new Date('2026-11-20T00:00:00Z'), 10, 20]);
    });
    files.push(plan);
    const planParsed = await parseLineplan(plan);
    assert.equal(planParsed.detail.sheet, 'WEEKLYPLAN');
    assert.deepEqual(planParsed.detail.headers_used, {
      group: 'Group',
      row_name: 'Row name',
      order_description: 'Order description',
      customer: 'Customer',
      production_start: 'Production start',
      week_columns: ['2026-11-23', '2026-11-30'],
    });

    const selection = await writeWorkbook('selection-metadata', (wb) => {
      const ws = wb.addWorksheet('19th Nov');
      ws.addRow(['UNIT', 'FG IMAN CODE', 'FINAL SELECTION QTY', 'PCD', 'STOCK']);
      ws.addRow(['37', '123696', 10, new Date('2026-11-23T00:00:00Z'), 5]);
    });
    files.push(selection);
    const selectionParsed = await parseSelection(selection);
    assert.equal(selectionParsed.detail.sheet, '19th Nov');
    assert.deepEqual(selectionParsed.detail.headers_used, {
      unit: 'UNIT',
      style: 'FG IMAN CODE',
      qty: 'FINAL SELECTION QTY',
      pcd: 'PCD',
      stock: 'STOCK',
    });
  } finally {
    await Promise.all(files.map((file) => fs.unlink(file)));
  }
});
