// ── READ endpoint ──────────────────────────────────────────────────────────
// action=all returns every tab in one go; otherwise ?sheet=Name returns one.
function doGet(e) {
  var denied = accessError(e);
  if (denied) return res({ error: denied });
  try {
    var ss = SpreadsheetApp.openById(setting('SHEET_ID'));
    if (e.parameter.action === 'all') return res({ data: readAll(ss), meta: automationInfo() });
    var ws = ss.getSheetByName(e.parameter.sheet);
    if (!ws) return res({ error: 'Sheet not found: ' + e.parameter.sheet });
    return res({ data: readRows(ws, ss.getSpreadsheetTimeZone()) });
  } catch (err) { return res({ error: err.message }); }
}

// ── WRITE endpoint ─────────────────────────────────────────────────────────
// One write at a time, so two phones can't move rows under each other.
//   id      (append, logService) a repeat of an id already saved is ignored: the app re-sends when a reply got lost
//   expect  (updateRow, deleteRow) the row as the app last saw it: if the sheet changed since, the row is
//           found again by its content, or nothing is changed
function doPost(e) {
  var denied = accessError(e);
  if (denied) return res({ error: denied });
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
  } catch (err) { return res({ error: 'Busy — try again in a moment' }); }
  try {
    return res(write(JSON.parse(e.parameter.data)));
  } catch (err) {
    return res({ error: err.message });
  } finally {
    SpreadsheetApp.flush();
    lock.releaseLock();
  }
}

function write(p) {
  if (p.action === 'backup') return { ok: true, name: backupNow() };
  var ss = SpreadsheetApp.openById(setting('SHEET_ID')), tz = ss.getSpreadsheetTimeZone();
  var ws = ss.getSheetByName(p.sheet);
  if (!ws) return { error: 'Sheet not found: ' + p.sheet };

  if (p.action === 'append' || p.action === 'logService') {
    if (alreadySaved(p.id)) return { ok: true, repeated: true };
    ws.appendRow(p.row);
    if (p.action === 'logService') advanceInterval(ss, p.row[2], p.row[1], p.row[0]);
    rememberId(p.id);
    return { ok: true };
  }
  if (p.action === 'updateCell') {
    ws.getRange(p.row, p.col).setValue(p.value);
    return { ok: true };
  }
  if (p.action === 'updateRow' || p.action === 'deleteRow') {
    var row = p.expect ? findRow(ws, tz, p.row, p.expect) : p.row;
    if (!row) return { error: 'This entry was changed or deleted elsewhere — sync and try again' };
    if (p.action === 'deleteRow') ws.deleteRow(row);
    else ws.getRange(row, 1, 1, p.values.length).setValues([p.values]);
    return { ok: true };
  }
  return { error: 'Unknown action: ' + p.action };
}

// ── Reading ──
// Dates go out as the day shown in the sheet. As Date values they would be sent in UTC, a day early in Thailand.
function readRows(ws, tz) {
  return ws.getDataRange().getValues().map(function(r) {
    return r.map(function(v) {
      return Object.prototype.toString.call(v) === '[object Date]' ? Utilities.formatDate(v, tz, 'yyyy-MM-dd') : v;
    });
  });
}
function readAll(ss) {
  addNewColumns(ss);
  var tz = ss.getSpreadsheetTimeZone(), out = {};
  Object.keys(HEADERS).forEach(function(name) {
    var ws = ss.getSheetByName(name);
    if (!ws) throw new Error('Sheet not found: ' + name + ' — run setup() in Apps Script');
    out[name] = readRows(ws, tz);
  });
  return out;
}

// ── Writing ──
function findRow(ws, tz, row, expect) {
  var rows = readRows(ws, tz);
  function same(r) {
    for (var i = 0; i < Math.max(r.length, expect.length); i++)
      if (String(r[i] === undefined ? '' : r[i]) !== String(expect[i] === undefined || expect[i] === null ? '' : expect[i])) return false;
    return true;
  }
  if (row > 1 && rows[row - 1] && same(rows[row - 1])) return row;
  for (var i = 1; i < rows.length; i++) if (same(rows[i])) return i + 1;
  return 0;
}
// "Last done" only moves forward, so logging an old service doesn't bring its reminder back.
function advanceInterval(ss, type, km, date) {
  var ws = ss.getSheetByName('ServiceIntervals');
  if (!ws) return;
  addNewColumns(ss);
  var rows = readRows(ws, ss.getSpreadsheetTimeZone());
  for (var i = 1; i < rows.length; i++) {
    if (rows[i][0] !== type || km < (Number(rows[i][2]) || 0)) continue;
    ws.getRange(i + 1, 3).setValue(km);
    if (!rows[i][4] || date > rows[i][4]) ws.getRange(i + 1, 5).setValue(date);
  }
}
function savedIds() { return JSON.parse(PropertiesService.getScriptProperties().getProperty('RECENT_IDS') || '[]'); }
function alreadySaved(id) { return !!id && savedIds().indexOf(id) >= 0; }
function rememberId(id) {
  if (id) PropertiesService.getScriptProperties().setProperty('RECENT_IDS', JSON.stringify(savedIds().concat(id).slice(-200)));
}

function res(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
