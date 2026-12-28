// Runs the real backend (src/*.gs, in file order) against an in-memory fake of Google Sheets.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = path.join(__dirname, '..', 'src');
const TZ = 'Asia/Bangkok';
const day = s => new Date(s + 'T00:00:00+07:00');
// Like Sheets, 'yyyy-MM-dd' text becomes a Date
const store = v => (/^\d{4}-\d\d-\d\d$/.test(v) ? day(v) : v);

function makeSheet(name) {
  const rows = [];
  let maxRows = 100;
  return {
    name, rows,
    getLastRow: () => rows.length,
    getMaxRows: () => maxRows,
    insertRowsAfter(at, n) { maxRows += n; },
    setFrozenRows() {},
    appendRow(r) { rows.push(r.map(store)); },
    deleteRow(n) { rows.splice(n - 1, 1); },
    getDataRange: () => ({ getValues: () => (rows.length ? rows.map(r => r.slice()) : [['']]) }),
    getRange(r, c, nr = 1) {
      if (r + nr - 1 > maxRows) throw new Error('The coordinates of the range are outside the dimensions of the sheet.');
      const rng = {
        setValues(v) {
          v.forEach((row, i) => {
            while (rows.length < r + i) rows.push([]);
            row.forEach((x, j) => { rows[r - 1 + i][c - 1 + j] = store(x); });
          });
          return rng;
        },
        setValue: x => rng.setValues([[x]]),
        setBackground: () => rng, setFontColor: () => rng, setFontWeight: () => rng,
      };
      return rng;
    },
  };
}

function createBackend(props = { SHEET_ID: 'sheet-id', SECRET: 'pw' }) {
  const sheets = { Sheet1: makeSheet('Sheet1') };
  const ss = {
    getSheetByName: n => sheets[n] || null,
    insertSheet: n => (sheets[n] = makeSheet(n)),
    getSheets: () => Object.values(sheets),
    deleteSheet: s => { delete sheets[s.name]; },
    getSpreadsheetTimeZone: () => TZ,
  };
  const context = {
    SpreadsheetApp: { openById(id) { if (id !== 'sheet-id') throw new Error('Spreadsheet not found'); return ss; } },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => (k in props ? props[k] : null) }) },
    ContentService: { createTextOutput: t => ({ setMimeType: () => t }), MimeType: { JSON: 'json' } },
    Utilities: { formatDate: (d, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(d) },
    Logger: { log() {} },
  };
  vm.createContext(context);
  for (const f of fs.readdirSync(SRC).filter(n => n.endsWith('.gs')).sort())
    vm.runInContext(fs.readFileSync(path.join(SRC, f), 'utf8'), context, { filename: f });
  const get = parameter => JSON.parse(context.doGet({ parameter }));
  const post = (s, data) => JSON.parse(context.doPost({ parameter: { s, data: JSON.stringify(data) } }));
  const counts = () => Object.fromEntries(Object.values(sheets).map(x => [x.name, x.rows.length - 1]));
  return { context, sheets, get, post, counts, day };
}
module.exports = { createBackend };
