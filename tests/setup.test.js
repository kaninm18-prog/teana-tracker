// setup() and the two imports can be run again without losing or duplicating records.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createBackend } = require('./harness');

const COUNTS = { FuelLog: 145, MaintenanceLog: 42, RepairLog: 4, ServiceIntervals: 9 };
const runAll = b => { b.context.setup(); b.context.importHistoricalData(); b.context.importFuelHistory(); };
const snapshot = b => JSON.stringify(Object.values(b.sheets).map(s => [s.name, s.rows]));

test('a first run loads everything, a second changes nothing', () => {
  const b = createBackend();
  runAll(b);
  assert.deepEqual(b.counts(), COUNTS);
  const before = snapshot(b);
  runAll(b);
  assert.equal(snapshot(b), before);
});

test('records added or corrected in the app survive a re-run', () => {
  const b = createBackend();
  runAll(b);
  b.sheets.FuelLog.rows.push([b.day('2026-12-01'), 80000, 40, 1400, 35]);
  b.sheets.ServiceIntervals.rows[1][2] = 79000;
  b.sheets.MaintenanceLog.rows[2][4] = 999;
  const before = snapshot(b);
  runAll(b);
  assert.equal(snapshot(b), before);
});

test('only an empty Sheet1 is deleted, and the imports work in either order', () => {
  const b = createBackend();
  b.sheets.Sheet1.rows.push(['mine']);
  b.context.setup();
  assert.ok(b.sheets.Sheet1);
  b.context.importFuelHistory();
  b.context.importHistoricalData();
  assert.deepEqual(b.counts(), { Sheet1: 0, ...COUNTS });
});
