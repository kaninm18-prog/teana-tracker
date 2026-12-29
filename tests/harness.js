// Runs the real backend (src/*.gs plus js/logic.js, as deployed) against an in-memory fake of Google's services.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = path.join(__dirname, '..', 'src');
const TZ = 'Asia/Bangkok';
const day = s => new Date(s + 'T00:00:00+07:00');
// Like Sheets, 'yyyy-MM-dd' text becomes a Date
const store = v => (/^\d{4}-\d\d-\d\d$/.test(v) ? day(v) : v);

// Like Sheets, every row comes back as wide as the widest
const square = rows => { const w = Math.max(...rows.map(r => r.length)); return rows.map(r => Array.from({ length: w }, (_, i) => r[i] ?? '')); };

function makeSheet(name) {
  const rows = [];
  let maxRows = 100, maxCols = 26;
  return {
    name, rows,
    getLastRow: () => rows.length,
    getMaxRows: () => maxRows,
    insertRowsAfter(at, n) { maxRows += n; },
    getMaxColumns: () => maxCols,
    setMaxColumns(n) { maxCols = n; },
    insertColumnsAfter(at, n) { maxCols += n; },
    setFrozenRows() {},
    appendRow(r) { rows.push(r.map(store)); },
    deleteRow(n) { rows.splice(n - 1, 1); },
    getDataRange: () => ({ getValues: () => (rows.length ? square(rows) : [['']]) }),
    getRange(r, c, nr = 1, nc = 1) {
      if (r + nr - 1 > maxRows || c + nc - 1 > maxCols) throw new Error('The coordinates of the range are outside the dimensions of the sheet.');
      const rng = {
        setValues(v) {
          v.forEach((row, i) => {
            while (rows.length < r + i) rows.push([]);
            row.forEach((x, j) => { rows[r - 1 + i][c - 1 + j] = store(x); });
          });
          return rng;
        },
        getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => (rows[r - 1 + i] || [])[c - 1 + j] ?? '')),
        setValue: x => rng.setValues([[x]]),
        setBackground: () => rng, setFontColor: () => rng, setFontWeight: () => rng,
      };
      return rng;
    },
  };
}

// opts.now: what the backend sees as the current time
function createBackend(props = { SHEET_ID: 'sheet-id', SECRET: 'pw' }, opts = {}) {
  const sheets = { Sheet1: makeSheet('Sheet1') };
  const clock = { now: opts.now || '2026-12-28T08:00:00+07:00' };
  const mails = [], files = [];
  let triggers = [], locked = 0;
  const ss = {
    getId: () => 'sheet-id', getName: () => 'Teana',
    getSheetByName: n => sheets[n] || null,
    insertSheet: n => (sheets[n] = makeSheet(n)),
    getSheets: () => Object.values(sheets),
    deleteSheet: s => { delete sheets[s.name]; },
    getSpreadsheetTimeZone: () => TZ,
  };
  const newFile = name => {
    const f = { name, at: files.length, trashed: false, getName: () => name, getDateCreated: () => f.at, setTrashed(v) { f.trashed = v; } };
    files.push(f);
    return f;
  };
  const folder = { getFiles() { const l = files.filter(f => !f.trashed); return { hasNext: () => l.length > 0, next: () => l.shift() }; } };
  let folderMade = false;
  const newTrigger = fn => {
    const t = { fn, getHandlerFunction: () => fn, create() { triggers.push(t); } };
    for (const k of ['timeBased', 'everyDays', 'atHour', 'inTimezone', 'onWeekDay']) t[k] = () => t;
    return t;
  };
  const context = {
    console,
    SpreadsheetApp: { openById(id) { if (id !== 'sheet-id') throw new Error('Spreadsheet not found'); return ss; }, flush() {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => (k in props ? props[k] : null), setProperty(k, v) { props[k] = String(v); } }) },
    ContentService: { createTextOutput: t => ({ setMimeType: () => t }), MimeType: { JSON: 'json' } },
    Utilities: { formatDate: (d, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(d) },
    LockService: { getScriptLock: () => ({ waitLock() { locked++; }, releaseLock() { locked--; } }) },
    Session: { getEffectiveUser: () => ({ getEmail: () => 'me@example.com' }) },
    MailApp: { sendEmail(to, subject, body) { mails.push({ to, subject, body }); } },
    ScriptApp: { WeekDay: { SUNDAY: 0 }, newTrigger, getProjectTriggers: () => triggers.slice(), deleteTrigger(t) { triggers = triggers.filter(x => x !== t); } },
    DriveApp: {
      getFoldersByName: () => ({ hasNext: () => folderMade, next: () => folder }),
      createFolder() { folderMade = true; return folder; },
      getFileById: () => ({ makeCopy: newFile }),
    },
    Logger: { log() {} },
    __now: () => Date.parse(clock.now),
  };
  vm.createContext(context);
  vm.runInContext('Date = (function(R) { function D() { return arguments.length ? new (Function.prototype.bind.apply(R, [null].concat([].slice.call(arguments))))() : new R(__now()); }' +
    ' D.prototype = R.prototype; D.UTC = R.UTC; D.parse = R.parse; return D; })(Date);', context);
  const sources = fs.readdirSync(SRC).filter(n => n.endsWith('.gs')).sort().map(f => path.join(SRC, f));
  for (const f of sources.concat(path.join(__dirname, '..', 'js', 'logic.js')))
    vm.runInContext(fs.readFileSync(f, 'utf8'), context, { filename: f });
  const get = parameter => JSON.parse(context.doGet({ parameter }));
  const post = (s, data) => { const r = JSON.parse(context.doPost({ parameter: { s, data: JSON.stringify(data) } })); if (locked) throw new Error('lock not released'); return r; };
  const counts = () => Object.fromEntries(Object.values(sheets).map(x => [x.name, x.rows.length - 1]));
  return { context, sheets, get, post, counts, day, props, mails, files, clock, triggers: () => triggers.map(t => t.fn) };
}
module.exports = { createBackend };
