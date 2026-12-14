'use strict';
// Tests run on their own database so they never touch the real working data.
process.env.DB_NAME = process.env.DB_NAME_TEST || 'stimulationMcFc_test';
const db = require('../src/db');

async function fresh() {
  await db.initDatabase();
  await db.wipeWork();
}

module.exports = { db, fresh };
