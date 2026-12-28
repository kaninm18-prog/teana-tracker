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
