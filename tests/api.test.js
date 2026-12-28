// The web-app entry points: password and row actions. Run with `npm test`.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createBackend } = require('./harness');

test('a wrong or missing password is refused', () => {
  const b = createBackend();
  b.context.setup();
  assert.deepEqual(b.get({ s: 'nope', sheet: 'FuelLog' }), { error: 'Unauthorized' });
  assert.deepEqual(b.get({ sheet: 'FuelLog' }), { error: 'Unauthorized' });
  assert.deepEqual(b.post('nope', { sheet: 'FuelLog', action: 'deleteRow', row: 1 }), { error: 'Unauthorized' });
});

test('with no SECRET set, every request is refused', () => {
  const b = createBackend({ SHEET_ID: 'sheet-id' });
  for (const s of [undefined, null, '', 'null']) assert.match(b.get({ s, sheet: 'FuelLog' }).error, /SECRET is not set/);
  assert.match(b.post('', {}).error, /SECRET is not set/);
});

test('a missing SHEET_ID says where to add it', () => {
  assert.throws(() => createBackend({ SECRET: 'pw' }).context.setup(), /SHEET_ID is not set.*Script Properties/);
});

test('rows can be added, changed, deleted and read back', () => {
  const b = createBackend();
  b.context.setup();
  const rows = () => b.get({ s: 'pw', sheet: 'RepairLog' }).data.slice(1).map(r => r.slice(1));
  assert.deepEqual(b.post('pw', { sheet: 'RepairLog', action: 'append', row: ['2026-01-01', 1, 'a', 10, ''] }), { ok: true });
  b.post('pw', { sheet: 'RepairLog', action: 'updateCell', row: 2, col: 4, value: 20 });
  assert.deepEqual(rows(), [[1, 'a', 20, '']]);
  b.post('pw', { sheet: 'RepairLog', action: 'updateRow', row: 2, values: ['2026-01-01', 2, 'b', 30, 'x'] });
  assert.deepEqual(rows(), [[2, 'b', 30, 'x']]);
  b.post('pw', { sheet: 'RepairLog', action: 'deleteRow', row: 2 });
  assert.deepEqual(rows(), []);
  assert.match(b.post('pw', { sheet: 'RepairLog', action: 'zap' }).error, /Unknown action/);
  assert.match(b.get({ s: 'pw', sheet: 'Nope' }).error, /Sheet not found/);
});

const ready = () => { const b = createBackend(); b.context.setup(); return b; };
const all = b => b.get({ s: 'pw', action: 'all' }).data;

test('dates come back as the day in the sheet, not shifted to UTC', () => {
  const b = ready();
  b.post('pw', { sheet: 'FuelLog', action: 'append', row: ['2026-01-01', 1000, 40, 1400, 35, true] });
  assert.deepEqual(all(b).FuelLog[1], ['2026-01-01', 1000, 40, 1400, 35, true]);
  assert.equal(b.get({ s: 'pw', sheet: 'FuelLog' }).data[1][0], '2026-01-01');
});

test('an entry sent twice with the same id is saved once', () => {
  const b = ready();
  const p = { sheet: 'RepairLog', action: 'append', id: 'x1', row: ['2026-01-01', 1, 'a', 10, ''] };
  assert.deepEqual(b.post('pw', p), { ok: true });
  assert.equal(b.post('pw', p).repeated, true);
  b.post('pw', { ...p, id: 'x2' });
  assert.equal(b.counts().RepairLog, 2);
});

test('edit and delete follow a row that moved, and refuse one that changed', () => {
  const b = ready();
  const A = ['2026-01-01', 1, 'a', 10, ''], B = ['2026-01-02', 2, 'b', 20, 'x'], C = ['2026-01-03', 3, 'c', 30, ''];
  for (const row of [A, B, C]) b.post('pw', { sheet: 'RepairLog', action: 'append', row });
  b.sheets.RepairLog.rows.splice(1, 1);                                             // A deleted on another phone: B and C moved up
  assert.deepEqual(b.post('pw', { sheet: 'RepairLog', action: 'deleteRow', row: 3, expect: B }), { ok: true });
  assert.deepEqual(all(b).RepairLog.slice(1), [C]);
  assert.match(b.post('pw', { sheet: 'RepairLog', action: 'updateRow', row: 2, expect: B, values: A }).error, /changed or deleted elsewhere/);
  assert.match(b.post('pw', { sheet: 'RepairLog', action: 'deleteRow', row: 1, expect: B }).error, /changed or deleted elsewhere/);
  assert.deepEqual(all(b).RepairLog.slice(1), [C]);
});

test('logging a service moves "last done" forward, never back', () => {
  const b = ready();
  const oil = () => all(b).ServiceIntervals.find(r => r[0] === 'Oil Change').slice(2);
  b.post('pw', { sheet: 'MaintenanceLog', action: 'logService', row: ['2026-06-01', 78000, 'Oil Change', '', 900] });
  assert.deepEqual(oil(), [78000, '', '2026-06-01']);
  b.post('pw', { sheet: 'MaintenanceLog', action: 'logService', row: ['2024-01-01', 66000, 'Oil Change', '', 900] });
  assert.deepEqual(oil(), [78000, '', '2026-06-01']);
  assert.equal(b.counts().MaintenanceLog, 2);
});

test('an error answers as an error and frees the lock', () => {
  const b = ready();
  assert.ok(b.post('pw', { sheet: 'RepairLog', action: 'append' }).error);
  assert.deepEqual(b.post('pw', { sheet: 'RepairLog', action: 'append', row: ['2026-01-01', 1, 'a', 10, ''] }), { ok: true });
});
