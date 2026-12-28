// ── READ endpoint ──────────────────────────────────────────────────────────
function doGet(e) {
  var denied = accessError(e);
  if (denied) return res({ error: denied });
  var ss = SpreadsheetApp.openById(setting('SHEET_ID'));
  var ws = ss.getSheetByName(e.parameter.sheet);
  if (!ws) return res({ error: 'Sheet not found: ' + e.parameter.sheet });
  return res({ data: ws.getDataRange().getValues() });
}

// ── WRITE endpoint ─────────────────────────────────────────────────────────
function doPost(e) {
  var denied = accessError(e);
  if (denied) return res({ error: denied });
  var p  = JSON.parse(e.parameter.data);
  var ss = SpreadsheetApp.openById(setting('SHEET_ID'));
  var ws = ss.getSheetByName(p.sheet);
  if (!ws) return res({ error: 'Sheet not found: ' + p.sheet });
  if (p.action === 'append') {
    ws.appendRow(p.row);
    return res({ ok: true });
  }
  if (p.action === 'updateCell') {
    ws.getRange(p.row, p.col).setValue(p.value);
    return res({ ok: true });
  }
  if (p.action === 'updateRow') {
    ws.getRange(p.row, 1, 1, p.values.length).setValues([p.values]);
    return res({ ok: true });
  }
  if (p.action === 'deleteRow') {
    ws.deleteRow(p.row);
    return res({ ok: true });
  }
  return res({ error: 'Unknown action: ' + p.action });
}

function res(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
