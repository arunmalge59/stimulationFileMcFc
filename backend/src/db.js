'use strict';
/**
 * MySQL access (port of stim/db.py).
 *
 *   working tables : uploads, po_lines, po_conflicts, fc_weekly, plan_rows, plan_qty, plan_blocks, prev_po,
 *                    adjustments, selection, settings   -> wiped on every server start / page refresh
 *   kept for ever  : merchants (style -> merchant master data)
 */
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');

const config = {
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'stimulationMcFc',
};

const SCHEMA_FILE = path.join(__dirname, '..', '..', 'database', 'schema.sql');
const SEED_FILE = path.join(__dirname, '..', 'seed_merchants.json');

const WORK_TABLES = ['po_lines', 'po_conflicts', 'fc_weekly', 'plan_qty', 'plan_rows', 'plan_blocks', 'prev_po',
  'adjustments', 'selection', 'settings', 'uploads'];

const DEFAULT_SETTINGS = {
  lag_weeks: 2,          // Difference row = cumulative plan from N weeks earlier - G.TTL
  n_weeks: 43,           // weekly columns (16-Nov-2026 .. 6-Sep-2027 in the Week-45 file)
  fc_extra_weeks: 0,     // 0/empty/auto = derive extra weekly FC columns from the forecast upload
  overflow_months: 4,    // PO month buckets after the last weekly column
  include_oe: 1,
  start_offset_weeks: 2, // first column = first forecast week + 2 weeks (wk45 -> wk47)
  start_monday: '',      // optional manual override (YYYY-MM-DD)
  month_rule_day: 3,     // which weekday decides the month of a week after the last column (0=Mon, 3=Thu, 6=Sun)
  pre_mode: 'mc',        // mc: month columns (Sep, Oct, Nov ...) are filled from the MC files | blank: left empty
};

let pool = null;

/** Thin wrapper so the same code runs on a pooled connection or inside a transaction. */
class Db {
  constructor(conn) { this.c = conn; }

  async all(sql, params = []) {
    const [rows] = await this.c.query(sql, params);
    return rows;
  }

  async one(sql, params = []) {
    const rows = await this.all(sql, params);
    return rows.length ? rows[0] : null;
  }

  /** INSERT / UPDATE / DELETE -> {insertId, affectedRows} */
  async run(sql, params = []) {
    const [res] = await this.c.query(sql, params);
    return res;
  }

  /** Bulk insert in chunks: sql like 'INSERT INTO t(a,b) VALUES ?' */
  async bulk(sql, rows, chunk = 2000) {
    for (let i = 0; i < rows.length; i += chunk) {
      await this.c.query(sql, [rows.slice(i, i + chunk)]);
    }
  }
}

function getPool() {
  if (!pool) {
    pool = mysql.createPool({
      host: config.host,
      port: config.port,
      user: config.user,
      password: config.password,
      database: config.database,
      waitForConnections: true,
      connectionLimit: 10,
      charset: 'utf8mb4',
      dateStrings: true,        // DATE / DATETIME come back as 'YYYY-MM-DD' strings (no time-zone surprises)
      decimalNumbers: true,
    });
  }
  return pool;
}

/** Run fn(db) on a pooled connection (auto-commit). */
async function connect(fn) {
  const conn = await getPool().getConnection();
  try {
    return await fn(new Db(conn));
  } finally {
    conn.release();
  }
}

/** Run fn(db) inside one transaction: commit when it finishes, roll back when it throws. */
async function transaction(fn) {
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const out = await fn(new Db(conn));
    await conn.commit();
    return out;
  } catch (e) {
    try { await conn.rollback(); } catch (e2) { /* ignore */ }
    throw e;
  } finally {
    conn.release();
  }
}

/** Create the database + tables from database/schema.sql when they do not exist yet. */
async function initDatabase() {
  const conn = await mysql.createConnection({
    host: config.host, port: config.port, user: config.user, password: config.password,
    multipleStatements: true,
  });
  try {
    let sql = fs.readFileSync(SCHEMA_FILE, 'utf8');
    sql = sql.replace(/stimulationMcFc/g, config.database);
    await conn.query(sql);
    const [columns] = await conn.query(
      'SELECT COUNT(*) AS n FROM information_schema.COLUMNS '
      + "WHERE TABLE_SCHEMA=? AND TABLE_NAME='selection' AND COLUMN_NAME='stock'",
      [config.database],
    );
    if (!columns[0].n) await conn.query('ALTER TABLE selection ADD COLUMN stock DOUBLE NULL');
  } finally {
    await conn.end();
  }
  const merchants = await getMerchants();
  if (!Object.keys(merchants).length && fs.existsSync(SEED_FILE)) {
    const seed = JSON.parse(fs.readFileSync(SEED_FILE, 'utf8'));
    await connect((db) => db.bulk('INSERT IGNORE INTO merchants(style, merchant) VALUES ?', Object.entries(seed)));
  }
}

async function getSettings(db) {
  const s = { ...DEFAULT_SETTINGS };
  for (const r of await db.all('SELECT setting_key, setting_value FROM settings')) {
    let value;
    try {
      value = JSON.parse(r.setting_value);
    } catch (e) {
      value = r.setting_value;
    }
    if (r.setting_key === 'fc_extra_weeks' && value === 7) {
      value = 0;
      await db.run(
        "UPDATE settings SET setting_value='0' WHERE setting_key='fc_extra_weeks'",
      );
    }
    s[r.setting_key] = value;
  }
  return s;
}

async function setSetting(db, key, value) {
  await db.run(
    'INSERT INTO settings(setting_key, setting_value) VALUES(?, ?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)',
    [key, JSON.stringify(value)],
  );
}

// ---------------- merchant master (persistent)
async function getMerchants() {
  return connect(async (db) => {
    const out = {};
    for (const r of await db.all('SELECT style, merchant FROM merchants ORDER BY style')) out[r.style] = r.merchant;
    return out;
  });
}

async function setMerchant(style, merchant) {
  return connect((db) => db.run(
    'INSERT INTO merchants(style, merchant) VALUES(?, ?) ON DUPLICATE KEY UPDATE merchant = VALUES(merchant)',
    [style, merchant],
  ));
}

async function delMerchant(style) {
  return connect((db) => db.run('DELETE FROM merchants WHERE style = ?', [style]));
}

/** Everything except the merchant master is forgotten. */
async function wipeWork() {
  const conn = await getPool().getConnection();
  try {
    await conn.query('SET FOREIGN_KEY_CHECKS = 0');
    for (const t of WORK_TABLES) await conn.query(`TRUNCATE TABLE \`${t}\``);
    await conn.query('SET FOREIGN_KEY_CHECKS = 1');
  } finally {
    conn.release();
  }
}

async function closePool() {
  if (pool) { await pool.end(); pool = null; }
}

module.exports = {
  config, DEFAULT_SETTINGS, Db, connect, transaction, initDatabase, getSettings, setSetting,
  getMerchants, setMerchant, delMerchant, wipeWork, closePool,
};
