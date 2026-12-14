'use strict';
/**
 * Helpers (port of stim/util.py).
 *
 * Dates are handled as ISO strings 'YYYY-MM-DD' everywhere (no time zones involved).
 * Weekday numbers follow Python: Monday = 0 ... Sunday = 6.
 */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const pad = (n, w = 2) => String(n).padStart(w, '0');

/** Date (UTC) or ISO string -> 'YYYY-MM-DD' */
function isoOf(y, m, d) {
  return `${pad(y, 4)}-${pad(m)}-${pad(d)}`;
}

function parseIso(s) {
  const [y, m, d] = s.split('-').map(Number);
  return { y, m, d };
}

function toUtcMs(iso) {
  const { y, m, d } = parseIso(iso);
  return Date.UTC(y, m - 1, d);
}

function fromUtcMs(ms) {
  const dt = new Date(ms);
  return isoOf(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

function addDays(iso, n) {
  return fromUtcMs(toUtcMs(iso) + n * 86400000);
}

/** Python date.weekday(): Monday = 0 */
function weekday(iso) {
  return (new Date(toUtcMs(iso)).getUTCDay() + 6) % 7;
}

/** Business rule: every date (Mon..Sun) is represented by the Monday of its week. */
function mondayOf(iso) {
  return addDays(iso, -weekday(iso));
}

/** Local "today" as ISO date. */
function todayIso() {
  const t = new Date();
  return isoOf(t.getFullYear(), t.getMonth() + 1, t.getDate());
}

/** First day of the month n months after the month of `iso` (python add_months in engine.py). */
function addMonths(iso, n) {
  const { y, m } = parseIso(iso);
  const total = y * 12 + (m - 1) + n;
  const yy = Math.floor(total / 12);
  const mm = total % 12;
  return isoOf(yy, mm + 1, 1);
}

/** 'YYYY-MM' key of a date */
const ymOf = (iso) => iso.slice(0, 7);

function monthAbbr(y, m) {
  return MONTHS[m - 1];
}

/** date.fromisocalendar(year, week, 1) */
function isoWeekMonday(week, year) {
  week = Math.trunc(week);
  year = Math.trunc(year);
  // Monday of ISO week 1 = Monday of the week that holds 4 January
  const jan4 = isoOf(year, 1, 4);
  const week1Monday = mondayOf(jan4);
  const res = addDays(week1Monday, (week - 1) * 7);
  // number of ISO weeks of that year (52 or 53)
  const nextWeek1 = mondayOf(isoOf(year + 1, 1, 4));
  const weeksInYear = Math.round((toUtcMs(nextWeek1) - toUtcMs(week1Monday)) / (7 * 86400000));
  if (week < 1 || week > weeksInYear) {
    throw new Error(`Invalid week: ${week}`);
  }
  return res;
}

/** ISO week number of a date (date.isocalendar()[1]) */
function isoWeekNumber(iso) {
  const thursday = addDays(mondayOf(iso), 3);
  const { y } = parseIso(thursday);
  const week1Monday = mondayOf(isoOf(y, 1, 4));
  return Math.round((toUtcMs(mondayOf(iso)) - toUtcMs(week1Monday)) / (7 * 86400000)) + 1;
}

/**
 * Return 'YYYY-MM-DD' for date cells, else null. Years < 2000 are rejected
 * (the source files sometimes hold stray numbers such as 5117 in date columns).
 */
function toDate(v) {
  if (!(v instanceof Date) || Number.isNaN(v.getTime())) return null;
  const y = v.getUTCFullYear();
  if (y < 2000) return null;
  return isoOf(y, v.getUTCMonth() + 1, v.getUTCDate());
}

/**
 * Normalise a style cell (123696, 123696.0, '123696', '00341568', '123696-D - TRAVEL') to a
 * 5-7 digit string, or null when the cell is not a style (e.g. 'BLANK').
 */
function normStyle(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'boolean') return null;
  let s;
  if (typeof v === 'number') {
    if (Number.isNaN(v) || !Number.isFinite(v)) return null;
    s = String(Math.trunc(v));
  } else if (v instanceof Date) {
    s = String(v); // never a style
  } else {
    s = String(v).trim();
  }
  if (/^\d+$/.test(s)) s = s.replace(/^0+/, '');
  const m = /^(\d{5,7})(?:\.0)?(?!\d)/.exec(s);
  return m ? m[1] : null;
}

const NUM_RE = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

function toNum(v) {
  if (typeof v === 'boolean' || v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isNaN(v) ? null : v;
  if (typeof v !== 'string') return null; // dates and other objects are not numbers
  const s = v.replace(/,/g, '').trim();
  if (!NUM_RE.test(s)) return null;
  return Number(s);
}

/**
 * Unit number of a unit cell / plan group:
 * 25, 'U25', 'UNIT-25', 'UNIT-43 P1' -> '25' / '43'; 'UNIT-193 (49)' -> '49'.
 */
function unitOf(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number' && Number.isFinite(v)) return String(Math.trunc(v));
  const s = String(v).trim();
  const m = /\((\d+)\)/.exec(s) || /(\d+)/.exec(s);
  return m ? String(parseInt(m[1], 10)) : null;
}

/** Python int() of a number / numeric string (throws like python's ValueError) */
function pyInt(v) {
  if (typeof v === 'number') return Math.trunc(v);
  const s = String(v).trim();
  if (!/^[+-]?\d+$/.test(s)) throw new Error(`invalid literal for int(): '${v}'`);
  return parseInt(s, 10);
}

/** Python round(): halves go to the even number. */
function pyRound(x) {
  if (Math.abs(x % 1) === 0.5) return 2 * Math.round(x / 2);
  return Math.round(x);
}

/** f"{round(x):,}" */
function fmtInt(x) {
  return pyRound(x).toLocaleString('en-US');
}

/** Python sorted() on strings (code point order) */
const cmpStr = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

module.exports = {
  MONTHS, pad, isoOf, parseIso, addDays, weekday, mondayOf, todayIso, addMonths, ymOf, monthAbbr,
  isoWeekMonday, isoWeekNumber, toDate, normStyle, toNum, unitOf, pyInt, pyRound, fmtInt, cmpStr,
};
