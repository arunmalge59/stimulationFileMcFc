'use strict';
/**
 * Small streaming .xlsx reader.
 *
 * It behaves like openpyxl's  load_workbook(read_only=True, data_only=True)  that the Python version used:
 *   - cell values are the cached values (formulas are not evaluated)
 *   - numeric cells with a date number-format are returned as JS Date (UTC midnight based)
 *   - big sheets are streamed, and reading can be stopped early (a 1-million-row sheet is never loaded)
 *
 * Values returned: null | number | string | boolean | Date
 */
const fs = require('fs');
const yauzl = require('yauzl');
const sax = require('sax');

// number formats that contain date / time letters (openpyxl BUILTIN_FORMATS 14-22, 45-47)
const BUILTIN_DATE_FORMATS = {
  14: 'mm-dd-yy', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM',
  20: 'h:mm', 21: 'h:mm:ss', 22: 'm/d/yy h:mm', 45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mmss.0',
};

/** openpyxl.styles.numbers.is_date_format */
function isDateFormat(fmt) {
  if (fmt === null || fmt === undefined) return false;
  fmt = String(fmt).split(';')[0];
  fmt = fmt.replace(/".*?"|\[.+\]/g, '');
  return /(?<![_\\])[dmhysDMHYS]/.test(fmt);
}

const localName = (n) => (n.includes(':') ? n.slice(n.indexOf(':') + 1) : n);

function colIndex(ref) {
  let n = 0;
  for (let i = 0; i < ref.length; i++) {
    const c = ref.charCodeAt(i);
    if (c >= 65 && c <= 90) n = n * 26 + (c - 64);
    else if (c >= 97 && c <= 122) n = n * 26 + (c - 96);
    else break;
  }
  return n - 1; // 0-based
}

function xmlUnescape(s) {
  return s
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function attrs(tag) {
  const out = {};
  const re = /([\w:.-]+)\s*=\s*"([^"]*)"/g;
  let m;
  while ((m = re.exec(tag))) out[m[1]] = xmlUnescape(m[2]);
  return out;
}

function serialToDate(serial, date1904) {
  const days = date1904 ? serial + 1462 : serial;
  return new Date(Math.round((days - 25569) * 86400000));
}

class XlsxBook {
  constructor(zip, entries) {
    this.zip = zip;
    this.entries = entries; // name -> entry
    this.sheets = [];       // [{name, entry}] in workbook order
    this.shared = null;
    this.dateXf = [];
    this.date1904 = false;
  }

  static async open(path) {
    if (!fs.existsSync(path)) throw new Error(`File not found: ${path}`);
    const zip = await new Promise((resolve, reject) =>
      yauzl.open(path, { lazyEntries: true, autoClose: false }, (err, z) => (err ? reject(err) : resolve(z))));
    const entries = {};
    await new Promise((resolve, reject) => {
      zip.on('entry', (e) => { entries[e.fileName] = e; zip.readEntry(); });
      zip.on('end', resolve);
      zip.on('error', reject);
      zip.readEntry();
    });
    const book = new XlsxBook(zip, entries);
    try {
      await book._init();
    } catch (e) {
      zip.close();
      throw e;
    }
    return book;
  }

  close() {
    try { this.zip.close(); } catch (e) { /* ignore */ }
  }

  _stream(name) {
    const e = this.entries[name];
    if (!e) return Promise.reject(new Error(`Part not found in the file: ${name}`));
    return new Promise((resolve, reject) => this.zip.openReadStream(e, (err, s) => (err ? reject(err) : resolve(s))));
  }

  async _text(name) {
    const s = await this._stream(name);
    const chunks = [];
    for await (const c of s) chunks.push(c);
    return Buffer.concat(chunks).toString('utf8');
  }

  async _init() {
    if (!this.entries['xl/workbook.xml']) throw new Error('This is not an Excel .xlsx file (xl/workbook.xml is missing).');
    const wbXml = await this._text('xl/workbook.xml');
    const relsXml = this.entries['xl/_rels/workbook.xml.rels'] ? await this._text('xl/_rels/workbook.xml.rels') : '';
    const rels = {};
    for (const m of relsXml.matchAll(/<Relationship\b[^>]*>/g)) {
      const a = attrs(m[0]);
      if (a.Id && a.Target) {
        rels[a.Id] = a.Target.startsWith('/') ? a.Target.slice(1) : 'xl/' + a.Target.replace(/^\.\//, '');
      }
    }
    const wbPr = /<workbookPr\b[^>]*>/.exec(wbXml);
    this.date1904 = !!(wbPr && /date1904\s*=\s*"(1|true)"/.test(wbPr[0]));
    for (const m of wbXml.matchAll(/<sheet\b[^>]*>/g)) {
      const a = attrs(m[0]);
      const rid = a['r:id'] || a['id'];
      const target = rels[rid];
      if (target && target.includes('worksheets/')) this.sheets.push({ name: a.name, part: target });
      else if (target && this.entries[target] && !target.includes('chartsheets/')) this.sheets.push({ name: a.name, part: target });
    }
    // styles: which cell formats are dates
    if (this.entries['xl/styles.xml']) {
      const st = await this._text('xl/styles.xml');
      const custom = {};
      const nf = /<numFmts\b[^>]*>([\s\S]*?)<\/numFmts>/.exec(st);
      if (nf) for (const m of nf[1].matchAll(/<numFmt\b[^>]*>/g)) { const a = attrs(m[0]); custom[a.numFmtId] = a.formatCode; }
      const cx = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(st);
      if (cx) {
        for (const m of cx[1].matchAll(/<xf\b[^>]*>/g)) {
          const id = attrs(m[0]).numFmtId;
          const code = custom[id] !== undefined ? custom[id] : BUILTIN_DATE_FORMATS[id];
          this.dateXf.push(isDateFormat(code));
        }
      }
    }
  }

  async _loadShared() {
    if (this.shared) return this.shared;
    this.shared = [];
    if (!this.entries['xl/sharedStrings.xml']) return this.shared;
    const stream = await this._stream('xl/sharedStrings.xml');
    await new Promise((resolve, reject) => {
      const p = sax.parser(true);
      let cur = null; let inT = false; let phon = 0;
      p.onopentag = (n) => {
        const nm = localName(n.name);
        if (nm === 'si') cur = '';
        else if (nm === 'rPh') phon++;
        else if (nm === 't') inT = true;
      };
      p.ontext = (t) => { if (inT && !phon && cur !== null) cur += t; };
      p.oncdata = p.ontext;
      p.onclosetag = (nn) => {
        const n = localName(nn);
        if (n === 'si') { this.shared.push(cur || ''); cur = null; }
        else if (n === 'rPh') phon--;
        else if (n === 't') inT = false;
      };
      p.onerror = reject;
      stream.on('data', (c) => { try { p.write(c.toString('utf8')); } catch (e) { reject(e); } });
      stream.on('end', () => { try { p.close(); resolve(); } catch (e) { reject(e); } });
      stream.on('error', reject);
    });
    return this.shared;
  }

  sheetNames() {
    return this.sheets.map((s) => s.name);
  }

  /**
   * Stream the rows of one sheet.
   * onRow(rowNumber (1-based), cells[]) may return false to stop reading.
   * Rows before `fromRow` and after `toRow` are not reported. Empty rows are not reported.
   */
  async eachRow(sheetIdx, onRow, { fromRow = 1, toRow = Infinity } = {}) {
    const shared = await this._loadShared();
    const sheet = this.sheets[sheetIdx];
    const stream = await this._stream(sheet.part);
    await new Promise((resolve, reject) => {
      const p = sax.parser(true);
      let stopped = false;
      let rowNum = 0; let cells = null; let colNo = 0;
      let c = null; let inV = false; let inIs = false; let inT = false; let phon = 0;
      const finish = () => { if (!stopped) { stopped = true; stream.destroy(); resolve(); } };
      p.onopentag = (n) => {
        if (stopped) return;
        switch (localName(n.name)) {
          case 'row':
            rowNum = n.attributes.r ? parseInt(n.attributes.r, 10) : rowNum + 1;
            cells = []; colNo = 0;
            break;
          case 'c': {
            const r = n.attributes.r;
            const ci = r ? colIndex(r) : colNo;
            colNo = ci + 1;
            c = { ci, t: n.attributes.t || 'n', s: n.attributes.s !== undefined ? parseInt(n.attributes.s, 10) : 0, v: null, is: '' };
            break;
          }
          case 'v': inV = true; break;
          case 'is': inIs = true; break;
          case 'rPh': phon++; break;
          case 't': inT = true; break;
          default:
        }
      };
      p.ontext = (t) => {
        if (stopped || !c) return;
        if (inV) c.v = (c.v || '') + t;
        else if (inIs && inT && !phon) c.is += t;
      };
      p.oncdata = p.ontext;
      p.onclosetag = (n) => {
        if (stopped) return;
        switch (localName(n)) {
          case 'v': inV = false; break;
          case 't': inT = false; break;
          case 'rPh': phon--; break;
          case 'is': inIs = false; break;
          case 'c': {
            if (cells && c) {
              let val = null;
              const t = c.t;
              if (t === 's') val = c.v === null ? null : (shared[parseInt(c.v, 10)] ?? null);
              else if (t === 'str') val = c.v;
              else if (t === 'inlineStr') val = c.is;
              else if (t === 'b') val = c.v === '1';
              else if (t === 'e') val = c.v;
              else if (t === 'd') { const d = new Date(c.v); val = Number.isNaN(d.getTime()) ? null : d; }
              else if (c.v !== null && c.v.trim() !== '') {
                const num = Number(c.v);
                if (Number.isNaN(num)) val = null;
                else if (this.dateXf[c.s]) val = num >= 1 ? serialToDate(num, this.date1904) : null; // time-only cells are not dates
                else val = num;
              }
              if (val !== null) { while (cells.length < c.ci) cells.push(null); cells[c.ci] = val; }
            }
            c = null;
            break;
          }
          case 'row': {
            if (rowNum > toRow) { finish(); break; }
            if (rowNum >= fromRow) {
              let go;
              try { go = onRow(rowNum, cells); } catch (e) { stopped = true; stream.destroy(); reject(e); return; }
              if (go === false) finish();
            }
            cells = null;
            break;
          }
          default:
        }
      };
      p.onerror = (e) => { if (!stopped) { stopped = true; stream.destroy(); reject(e); } };
      stream.on('data', (chunk) => {
        if (stopped) return;
        try { p.write(chunk.toString('utf8')); } catch (e) { if (!stopped) { stopped = true; stream.destroy(); reject(e); } }
      });
      stream.on('end', () => { if (!stopped) { stopped = true; try { p.close(); } catch (e) { /* ignore */ } resolve(); } });
      stream.on('error', (e) => { if (!stopped) { stopped = true; reject(e); } });
      stream.on('close', () => { if (!stopped) { stopped = true; resolve(); } });
    });
  }

  /** First n rows (1..n) as arrays; rows that do not exist are []. Optional column limit like iter_rows(max_col=). */
  async headRows(sheetIdx, n, maxCol = Infinity) {
    const out = Array.from({ length: n }, () => []);
    await this.eachRow(sheetIdx, (r, cells) => {
      if (r > n) return false;
      out[r - 1] = cells.length > maxCol ? cells.slice(0, maxCol) : cells;
      return r < n ? undefined : false;
    }, { toRow: n });
    return out;
  }

  /** Whole (small) sheet in memory: {get(r, c) (1-based), maxRow, maxCol} */
  async loadSheet(sheetIdx) {
    const rows = new Map();
    let maxRow = 0; let maxCol = 0;
    await this.eachRow(sheetIdx, (r, cells) => {
      rows.set(r, cells);
      if (r > maxRow) maxRow = r;
      if (cells.length > maxCol) maxCol = cells.length;
    });
    return {
      maxRow,
      maxCol,
      get(r, c) {
        const row = rows.get(r);
        if (!row) return null;
        const v = row[c - 1];
        return v === undefined ? null : v;
      },
    };
  }
}

module.exports = { XlsxBook, isDateFormat };
