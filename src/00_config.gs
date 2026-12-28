// ══════════════════════════════════════════════════════════════════════════
//  TEANA TRACKER — Google Apps Script Backend
//
//  Deployed from GitHub by .github/workflows/deploy-backend.yml.
//  Don't edit it in the Apps Script editor: the next deploy overwrites it.
//
//  Script Properties (Apps Script → Project Settings), never in code:
//    SHEET_ID   the spreadsheet's ID, from its URL
//    SECRET     the password typed on the app's setup screen
// ══════════════════════════════════════════════════════════════════════════

function setting(key) {
  var v = PropertiesService.getScriptProperties().getProperty(key);
  if (!v) throw new Error(key + ' is not set — add it in Apps Script → Project Settings → Script Properties');
  return v;
}

// Returns why a request is refused, or '' if it may go on.
function accessError(e) {
  var want = PropertiesService.getScriptProperties().getProperty('SECRET');
  if (!want) return 'SECRET is not set in Script Properties';
  return e.parameter.s === want ? '' : 'Unauthorized';
}
