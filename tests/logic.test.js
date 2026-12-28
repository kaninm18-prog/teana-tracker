// Calculations shared by the app and the email alerts (js/logic.js).
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const L = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'logic.js'), 'utf8'), L);
const plain = v => JSON.parse(JSON.stringify(v));
const make = t => L.parseData(Object.fromEntries(Object.entries(t).map(([k, rows]) => [k, [['header'], ...rows]])));
const fuel = (date, km, liters, full = true, price = liters * 35) => [date, km, liters, price, 35, full];
const near = (a, b) => assert.ok(Math.abs(a - b) < 0.01, `${a} is not ${b}`);

test('months are added within the calendar', () => {
  assert.equal(L.addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(L.addMonths('2026-12-28', -12), '2025-12-28');
  assert.equal(L.addMonths('2024-02-29', 12), '2025-02-28');
});

test('costs on 1 January and 31 December stay in their own year', () => {
  const d = make({ FuelLog: [fuel('2025-12-31', 1000, 10, true, 100), fuel('2026-01-01', 1100, 10, true, 7)] });
  assert.equal(L.yearCost(d, 2025).total, 100);
  assert.equal(L.yearCost(d, 2026).total, 7);
});

test('one mistyped reading does not become the current km', () => {
  const rows = [fuel('2026-01-01', 1000, 40), fuel('2026-01-10', 1400, 40), fuel('2026-01-20', 1800, 40), fuel('2026-02-01', 2200, 40)];
  for (const bad of [fuel('2026-01-15', 9900, 40), fuel('2026-01-15', 160, 40), fuel('2026-02-05', 226000, 40)]) {
    const d = make({ FuelLog: [...rows, bad] }), odo = L.cleanOdometer(d);
    assert.equal(odo.at(-1).km, 2200);
    assert.deepEqual(plain(L.dataIssues(d, odo, '2026-03-01').map(i => i.km)), [bad[1]]);
  }
});

test('km/L runs from full tank to full tank, adding part fills', () => {
  const d = make({ FuelLog: [fuel('2026-01-01', 1000, 45), fuel('2026-01-05', 1200, 15, false), fuel('2026-01-10', 1500, 35), fuel('2026-01-20', 1900, 40)] });
  const s = L.fuelSegments(d, L.cleanOdometer(d));
  assert.deepEqual(plain(s.map(x => x.kml)), [10, 10]);
  near(L.avgKml(s), 10);
});

test('fills from before the tick count as full from 30 litres', () => {
  const d = make({ FuelLog: [fuel('2026-01-01', 1, 16, ''), fuel('2026-01-01', 1, 44, '')] });
  assert.deepEqual(plain(d.fuel.map(f => f.full)), [false, true]);
});

test('a service is due by km or months, whichever comes first', () => {
  const base = { FuelLog: [fuel('2026-01-01', 10000, 40), fuel('2026-06-01', 12000, 40)] };
  const st = (iv, today) => { const s = L.allStatus(make({ ...base, ServiceIntervals: [iv] }), today).services[0]; return [s.level, L.dueText(s)]; };
  assert.deepEqual(st(['Oil', 5000, 10000, 6, '2026-01-01'], '2026-06-02'), ['soon', '3,000 km left · 29 days left']);
  assert.deepEqual(st(['Oil', 5000, 10000, 6, '2026-01-01'], '2026-07-02'), ['due', '3,000 km left · overdue 1 day']);
  assert.deepEqual(st(['Oil', 1500, 10000, 12, '2026-01-01'], '2026-06-02'), ['due', 'overdue 500 km · 213 days left']);
  assert.deepEqual(st(['Oil', 5000, 10000, '', ''], '2026-06-02'), ['ok', '3,000 km left']);
});

test('without a stored date, the last logged service of that type is used', () => {
  const d = make({ FuelLog: [fuel('2026-06-01', 12000, 40)], MaintenanceLog: [['2026-02-01', 10000, 'Oil', '', 1], ['2025-02-01', 5000, 'Oil', '', 1]], ServiceIntervals: [['Oil', '', 10000, 6, '']] });
  assert.equal(L.allStatus(d, '2026-06-02').services[0].dueDate, '2026-08-01');
});

test('renewing goes to the next date still ahead, even when several years late', () => {
  assert.equal(L.nextDue({ due: '2026-03-01', months: 12 }, '2026-02-20'), '2027-03-01');
  assert.equal(L.nextDue({ due: '2023-03-01', months: 12 }, '2026-04-01'), '2027-03-01');
});

test('running cost: distance is worked out even with a gap in the log', () => {
  const d = make({ FuelLog: [fuel('2024-01-01', 0 + 1000, 40), fuel('2026-01-01', 21000, 40, true, 5000), fuel('2026-07-01', 26000, 40, true, 5000)] });
  const r = L.runningCost(d, L.cleanOdometer(d), '2026-07-01');
  assert.ok(r.km > 9500 && r.km < 10500, String(r.km));
  near(r.perKm, 10000 / r.km);
  near(r.perMonth, 10000 / 12);
  near(r.forecast, 10000 + 10000 / 365 * 183);
});

test('odd entries are warned about before saving, normal ones are not', () => {
  const d = make({ FuelLog: [fuel('2026-01-01', 1000, 40), fuel('2026-01-10', 1400, 40)] }), odo = L.cleanOdometer(d);
  const w = (date, km, liters = 40, price = 1400) => L.checkEntry({ date, km, liters, price }, odo, '2026-01-20').join(' ');
  assert.equal(w('2026-01-20', 1800), '');
  assert.match(w('2026-01-20', 180), /lower than 1,400 km/);
  assert.match(w('2026-01-20', 18000), /16,600 km more/);
  assert.match(w('2026-01-05', 1500), /higher than 1,400 km/);
  assert.match(w('2026-01-21', 1800), /future/);
  assert.match(w('2026-01-20', 1800, 400), /more than the tank/);
  assert.match(w('2026-01-20', 1800, 40, 140), /per litre looks wrong/);
});

test('duplicate fill-ups are reported once', () => {
  const d = make({ FuelLog: [fuel('2026-01-01', 1000, 40), fuel('2026-01-01', 1000, 40)] });
  assert.deepEqual(plain(L.dataIssues(d, L.cleanOdometer(d), '2026-02-01').map(i => [i.gsRow, i.text])), [[3, 'This fill-up is in the log twice']]);
});
