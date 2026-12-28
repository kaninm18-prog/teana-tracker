// ── AUTOMATION: email alerts and weekly backup ─────────────────────────────
// Run setupAutomation() once from the Apps Script editor: it asks for permission to send you email and to
// save copies in your Drive. Safe to re-run. stopAutomation() turns both off.
var BACKUP_FOLDER = 'Teana Tracker Backups', BACKUP_KEEP = 12;
var APP_URL = 'https://kaninm18-prog.github.io/teana-tracker/';

function setupAutomation() {
  removeTriggers();
  var tz = SpreadsheetApp.openById(setting('SHEET_ID')).getSpreadsheetTimeZone();
  ScriptApp.newTrigger('dailyCheck').timeBased().everyDays(1).atHour(8).inTimezone(tz).create();
  ScriptApp.newTrigger('weeklyBackup').timeBased().onWeekDay(ScriptApp.WeekDay.SUNDAY).atHour(3).inTimezone(tz).create();
  PropertiesService.getScriptProperties().setProperty('AUTOMATION', 'on');
  var name = backupNow();
  MailApp.sendEmail(Session.getEffectiveUser().getEmail(), 'Teana Tracker: alerts are on',
    'You will get an email when a renewal or service is nearly due.\nFirst backup saved to "' + BACKUP_FOLDER + '" in your Drive: ' + name + '\n\n' + APP_URL);
  dailyCheck();
  Logger.log('✅ Email alerts and weekly backup are on');
}
function stopAutomation() {
  removeTriggers();
  PropertiesService.getScriptProperties().setProperty('AUTOMATION', 'off');
}
function removeTriggers() {
  ScriptApp.getProjectTriggers().forEach(function(t) {
    if (['dailyCheck', 'weeklyBackup'].indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t);
  });
}
// Shown in the app's Settings
function automationInfo() {
  var p = PropertiesService.getScriptProperties();
  return { on: p.getProperty('AUTOMATION') === 'on', lastCheck: p.getProperty('LAST_CHECK') || '', lastBackup: p.getProperty('LAST_BACKUP') || '' };
}

// ── Email alerts ──
// One email when an item gets near (30 days or 1,000 km), again at 7 days and when it is due, then weekly until done.
function dailyCheck() {
  var props = PropertiesService.getScriptProperties();
  var ss = SpreadsheetApp.openById(setting('SHEET_ID'));
  var today = Utilities.formatDate(new Date(), ss.getSpreadsheetTimeZone(), 'yyyy-MM-dd');
  var all = allStatus(parseData(readAll(ss)), today);
  var before = JSON.parse(props.getProperty('ALERTS_SENT') || '{}'), now = {}, fresh = false;
  var due = all.reminders.concat(all.services).filter(function(s) { return s.level !== 'ok'; });
  due.forEach(function(s) {
    var key = [s.item.type, s.name, s.dueDate, s.nextKM || ''].join('|'), was = before[key];
    var send = !was || was.level !== s.level || (s.level === 'due' && daysBetween(was.date, today) >= 7);
    if (send) fresh = true;
    now[key] = send ? { level: s.level, date: today } : was;
  });
  if (fresh) {
    var late = due.filter(function(s) { return s.level === 'due'; }).length;
    MailApp.sendEmail(Session.getEffectiveUser().getEmail(),
      'Teana: ' + (late ? late + ' due' : '') + (late && due.length > late ? ', ' : '') + (due.length > late ? (due.length - late) + ' coming up' : ''),
      due.map(function(s) {
        return (s.level === 'due' ? '🔴 ' : '🟠 ') + s.name + ': ' + dueText(s) + (s.dueDate ? ' (' + s.dueDate + ')' : '');
      }).join('\n') + '\n\n' + APP_URL);
  }
  props.setProperty('ALERTS_SENT', JSON.stringify(now));     // after sending, so a failed email is tried again tomorrow
  props.setProperty('LAST_CHECK', today);
}

// ── Backup ──
// Copies the spreadsheet to the folder above; the newest 12 copies are kept, older ones go to the Drive bin.
function weeklyBackup() { backupNow(); }
function backupNow() {
  var ss = SpreadsheetApp.openById(setting('SHEET_ID')), props = PropertiesService.getScriptProperties();
  var today = Utilities.formatDate(new Date(), ss.getSpreadsheetTimeZone(), 'yyyy-MM-dd');
  var it = DriveApp.getFoldersByName(BACKUP_FOLDER);
  var folder = it.hasNext() ? it.next() : DriveApp.createFolder(BACKUP_FOLDER);
  var prefix = ss.getName() + ' - backup ', name = prefix + today;
  DriveApp.getFileById(ss.getId()).makeCopy(name, folder);
  var files = [], fi = folder.getFiles();
  while (fi.hasNext()) { var f = fi.next(); if (f.getName().indexOf(prefix) === 0) files.push(f); }
  files.sort(function(a, b) { return b.getDateCreated() - a.getDateCreated(); });
  files.slice(BACKUP_KEEP).forEach(function(old) { old.setTrashed(true); });
  props.setProperty('LAST_BACKUP', today);
  return name;
}
