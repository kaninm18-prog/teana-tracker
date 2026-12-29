// ── SETUP: Create any missing sheets ──────────────────────────────────────
// Safe to re-run: a sheet that already has content is left untouched.
// To reset a sheet, delete its tab and run this again.
function setup() {
  var ss = SpreadsheetApp.openById(setting('SHEET_ID'));
  function makeSheet(name, headers, rows) {
    var s = ss.getSheetByName(name);
    if (!s) s = ss.insertSheet(name);
    if (s.getLastRow() > 0) { Logger.log(name + ': already set up, left as is'); return; }
    s.getRange(1, 1, 1, headers.length).setValues([headers])
      .setBackground('#1565c0').setFontColor('#ffffff').setFontWeight('bold');
    if (rows && rows.length)
      s.getRange(2, 1, rows.length, rows[0].length).setValues(rows);
    s.setFrozenRows(1);
  }
  makeSheet('FuelLog', HEADERS.FuelLog);
  makeSheet('MaintenanceLog', HEADERS.MaintenanceLog);
  makeSheet('RepairLog', HEADERS.RepairLog);
  makeSheet('Reminders', HEADERS.Reminders);
  makeSheet('ServiceIntervals', HEADERS.ServiceIntervals.slice(0, 3),
    [
      ['Oil Change',           5000,  72725],
      ['Tire Rotation',       10000,  73702],
      ['Brake Inspection',    20000,  63395],
      ['Air Filter',          15000,  73702],
      ['Engine Fluid Filter', 15000,  72725],
      ['AC Clean',            50000,  72725],
      ['Tire Change',         40000,  73702],
      ['ล้างหัวฉีด',          15000,  72725],
      ['Battery Change',      20000,  73702]
    ]);
  addNewColumns(ss);
  var def = ss.getSheetByName('Sheet1');
  if (def && def.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(def);
  Logger.log('Setup complete!');
}

// ── UPGRADE: add tabs and columns that came after the sheet was first set up ──
// Runs by itself when the app syncs. Only fills empty header cells, never touches data.
function addNewColumns(ss) {
  function style(range) { range.setBackground('#1565c0').setFontColor('#ffffff').setFontWeight('bold'); }
  if (!ss.getSheetByName('Reminders')) {
    var r = ss.insertSheet('Reminders');
    style(r.getRange(1, 1, 1, HEADERS.Reminders.length).setValues([HEADERS.Reminders]));
    r.setFrozenRows(1);
  }
  Object.keys(HEADERS).forEach(function(name) {
    var ws = ss.getSheetByName(name), want = HEADERS[name];
    if (!ws || ws.getLastRow() === 0) return;
    if (ws.getMaxColumns() < want.length) ws.insertColumnsAfter(ws.getMaxColumns(), want.length - ws.getMaxColumns());
    var have = ws.getRange(1, 1, 1, want.length).getValues()[0];
    want.forEach(function(h, i) {
      if (have[i] === h) return;
      if (have[i] !== '') throw new Error(name + ': column ' + (i + 1) + ' should be "' + h + '" but is "' + have[i] + '" — move that column to the right');
      style(ws.getRange(1, i + 1, 1, 1).setValues([[h]]));
    });
  });
}

// ── IMPORT HELPER: append only the rows a sheet does not have yet ─────────
// keyCols are the 0-based columns that identify a record. Cost, liters and shop
// are left out of the keys, so correcting them in the app does not cause a
// duplicate. A record whose key was edited, or that was deleted, is added again.
function appendMissing(ss, sheetName, rows, keyCols) {
  var ws = ss.getSheetByName(sheetName);
  if (!ws) { Logger.log(sheetName + ' sheet not found — run setup() first'); return; }
  var tz = ss.getSpreadsheetTimeZone();
  function keyOf(row) {
    return JSON.stringify(keyCols.map(function(c) {
      var v = row[c];
      // Sheets turns 'yyyy-MM-dd' text into Date values
      if (Object.prototype.toString.call(v) === '[object Date]')
        return Utilities.formatDate(v, tz, 'yyyy-MM-dd');
      return String(v).trim();
    }));
  }
  var seen = {};
  ws.getDataRange().getValues().slice(1).forEach(function(row) { seen[keyOf(row)] = true; });
  var missing = rows.filter(function(row) { return !seen[keyOf(row)]; });
  if (missing.length) {
    var start = ws.getLastRow() + 1;
    var extra = start + missing.length - 1 - ws.getMaxRows();
    if (extra > 0) ws.insertRowsAfter(ws.getMaxRows(), extra);
    ws.getRange(start, 1, missing.length, missing[0].length).setValues(missing);
  }
  Logger.log(sheetName + ': ' + missing.length + ' rows added, ' +
    (rows.length - missing.length) + ' already present');
}
