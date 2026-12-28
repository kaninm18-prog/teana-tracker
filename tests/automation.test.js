// Email alerts and the weekly backup.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createBackend } = require('./harness');

function withTax(due) {
  const b = createBackend();
  b.context.setup();
  b.sheets.ServiceIntervals.rows.length = 1;
  b.sheets.Reminders.appendRow(['Road tax', due, 12, '']);
  b.on = day => { b.clock.now = day + 'T08:00:00+07:00'; b.mails.length = 0; b.context.dailyCheck(); return b.mails.map(m => m.subject); };
  return b;
}

test('one email at 30 days, 7 days and overdue, then weekly, and quiet in between', () => {
  const b = withTax('2027-03-01');
  assert.deepEqual(b.on('2026-12-28'), []);
  assert.deepEqual(b.on('2027-01-30'), ['Teana: 1 coming up']);
  assert.match(b.mails[0].body, /Road tax: 30 days left \(2027-03-01\)/);
  assert.equal(b.mails[0].to, 'me@example.com');
  assert.deepEqual(b.on('2027-01-31'), []);
  assert.deepEqual(b.on('2027-02-22'), ['Teana: 1 coming up']);
  assert.deepEqual(b.on('2027-02-23'), []);
  assert.deepEqual(b.on('2027-03-02'), ['Teana: 1 due']);
  assert.deepEqual(b.on('2027-03-08'), []);
  assert.deepEqual(b.on('2027-03-09'), ['Teana: 1 due']);
  b.sheets.Reminders.rows[1][1] = b.day('2028-03-01');       // renewed
  assert.deepEqual(b.on('2027-03-20'), []);
  assert.deepEqual(b.on('2028-02-01'), ['Teana: 1 coming up']);
});

test('a failed email is tried again the next day', () => {
  const b = withTax('2027-01-10');
  const send = b.context.MailApp.sendEmail;
  b.context.MailApp.sendEmail = () => { throw new Error('quota'); };
  assert.throws(() => b.on('2026-12-28'), /quota/);
  b.context.MailApp.sendEmail = send;
  assert.deepEqual(b.on('2026-12-29'), ['Teana: 1 coming up']);
});

test('setupAutomation can be run twice without doubling the triggers', () => {
  const b = withTax('2028-01-01');
  assert.equal(b.get({ s: 'pw', action: 'all' }).meta.on, false);
  b.context.setupAutomation();
  b.context.setupAutomation();
  assert.deepEqual(b.triggers(), ['dailyCheck', 'weeklyBackup']);
  assert.deepEqual(b.get({ s: 'pw', action: 'all' }).meta, { on: true, lastCheck: '2026-12-28', lastBackup: '2026-12-28' });
  b.context.stopAutomation();
  assert.deepEqual(b.triggers(), []);
});

test('the newest 12 backups are kept, and other files in the folder are left alone', () => {
  const b = withTax('2028-01-01');
  b.context.DriveApp.getFileById().makeCopy('My own file');
  for (let i = 0; i < 14; i++) assert.equal(b.post('pw', { action: 'backup' }).ok, true);
  assert.equal(b.files.filter(f => !f.trashed && f.name.startsWith('Teana - backup')).length, 12);
  assert.equal(b.files[0].trashed, false);
  assert.deepEqual(b.files.slice(1, 4).map(f => f.trashed), [true, true, false]);
});
