#!/usr/bin/env node
// Browser check: the real app in Chromium against the real backend code (tests/harness.js), nothing reaches Google.
// Run from the repo root:   node tests/browser/app.check.js [screenshot-dir]
'use strict';
const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { createBackend } = require('../harness');

const ROOT = path.join(__dirname, '..', '..'), SHOTS = process.argv[2];
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json' };
const NOW = '2026-05-01T06:00:00+07:00';               // before 7 am in Thailand: still 30 April in UTC
const step = t => console.log('✓ ' + t);

(async () => {
  const srv = http.createServer((q, r) => {
    let p = q.url.split('?')[0]; if (p.endsWith('/')) p += 'index.html';
    const f = path.join(ROOT, p);
    if (!f.startsWith(ROOT) || !fs.existsSync(f)) { r.writeHead(404); return r.end(); }
    r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }); r.end(fs.readFileSync(f));
  });
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));

  const b = createBackend(undefined, { now: NOW });
  b.context.setup(); b.context.importHistoricalData(); b.context.importFuelHistory();
  b.sheets.RepairLog.appendRow(['2024-05-05', 65000, '<img src=x onerror=alert(1)>', 100, "Joe's \"Garage\""]);

  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'Asia/Bangkok', deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    page.setDefaultTimeout(8000);
    await page.clock.setFixedTime(new Date(NOW));
    const errors = [], dialogs = [];
    let accept = true, net = 'on';
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', d => { dialogs.push(d.message()); return accept ? d.accept() : d.dismiss(); });
    await ctx.route('https://script.google.com/**', async r => {
      if (net === 'off') return r.abort();
      const q = r.request();
      const out = q.method() === 'GET' ? b.get(Object.fromEntries(new URL(q.url()).searchParams))
        : (() => { const f = new URLSearchParams(q.postData()); return b.post(f.get('s'), JSON.parse(f.get('data'))); })();
      if (net === 'lost-reply') { net = 'off'; return r.abort(); }
      return r.fulfill({ json: out, headers: { 'access-control-allow-origin': '*' } });
    });
    const shot = async n => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, n + '.png'), fullPage: true }); };
    const text = sel => page.locator(sel).innerText();
    const synced = () => page.waitForFunction(() => /^Synced/.test(document.getElementById('syncTxt').textContent) && !syncing && !changing);
    const last = n => b.get({ s: 'pw', action: 'all' }).data[n].at(-1);

    await page.goto(`http://127.0.0.1:${srv.address().port}/`);
    await page.fill('#setupUrl', 'https://script.google.com/macros/s/FAKE/exec');
    await page.fill('#setupSecret', 'pw');
    await page.click('text=Save & Connect');
    await synced();
    assert.equal(await text('#qs-km'), '76,951');
    assert.equal(await page.inputValue('#fDate'), '2026-05-01');
    step('connects, shows the current km, and today is today before 7 am');

    await page.click('text=Add a renewal');
    await page.fill('#newRemName', 'Road tax (ภาษีรถ)'); await page.fill('#newRemDue', '2026-05-11');
    await page.click('#addReminderCard .btn'); await synced();
    await page.click('.back-btn');
    assert.match(await text('#reminderStatus'), /Road tax[\s\S]*Due 11 May 26[\s\S]*10 days left/);
    await shot('home');
    await page.click('#reminderStatus .mini-btn'); await synced();
    assert.equal(last('Reminders')[1], '2027-05-11');
    step('a renewal is added, shown as due soon, and moved on a year when done');

    await page.click('#nb-Fuel');
    assert.match(await text('#fHint'), /Last reading: 76,951 km on 20 Apr 26/);
    const fill = async (km, l, p) => { await page.fill('#fKM', km); await page.fill('#fLiters', l); await page.fill('#fPrice', p); };
    const before = b.counts().FuelLog;
    accept = false; dialogs.length = 0;
    await fill('7740', '42', '1500'); await page.click('text=Save Fuel Entry');
    assert.match(dialogs[0], /7,740 km is lower than 76,951 km/);
    assert.equal(b.counts().FuelLog, before);
    accept = true;
    await fill('77400', '42', '1500'); await page.uncheck('#fFull'); await shot('fuel'); await page.click('text=Save Fuel Entry'); await synced();
    assert.deepEqual(last('FuelLog'), ['2026-05-01', 77400, 42, 1500, 35.7143, false]);
    step('an odd km is questioned, a good entry is saved with its full-tank tick');

    net = 'off';
    await fill('77800', '40', '1400'); await page.click('text=Save Fuel Entry');
    await page.waitForFunction(() => document.getElementById('syncTxt').textContent === 'Offline');
    await page.click('#nb-Dashboard');
    assert.match(await text('#pendingBox'), /1 entry waiting/);
    await page.reload();
    await page.waitForFunction(() => document.getElementById('syncTxt').textContent === 'Offline');
    assert.equal(await text('#qs-km'), '77,800');
    await shot('offline');
    net = 'lost-reply';
    await page.click('text=Send now');
    await page.waitForFunction(() => !syncing && document.getElementById('syncTxt').textContent === 'Offline');
    net = 'on';
    await page.click('text=Send now'); await synced();
    assert.equal(await text('#pendingBox').catch(() => ''), '');
    assert.equal(b.counts().FuelLog, before + 2);
    step('offline: opens with the last data, keeps the entry, and sends it exactly once');

    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload(); await synced();
    const port = srv.address().port;
    srv.closeAllConnections(); await new Promise(ok => srv.close(ok)); net = 'off';
    await page.reload();
    await page.waitForFunction(() => document.getElementById('syncTxt').textContent === 'Offline');
    assert.equal(await text('#qs-km'), '77,800');
    await new Promise(ok => srv.listen(port, '127.0.0.1', ok)); net = 'on';
    await page.reload(); await synced();
    step('the app itself opens with no connection at all');

    await page.click('#nb-Maintenance');
    await page.fill('#mDate', '2024-03-03'); await page.fill('#mKM', '66000'); await page.selectOption('#mType', 'Oil Change');
    await page.click('text=Save Maintenance'); await synced();
    assert.equal(b.sheets.ServiceIntervals.rows[1][2], 72725);
    step('logging an old service leaves its reminder alone');

    await page.click('#nb-Repair'); await page.click('#st-repairHistory');
    assert.match(await text('#repairHistList'), /<img src=x onerror=alert\(1\)>/);
    assert.equal(await page.locator('#shopList option').getAttribute('value'), "Joe's \"Garage\"");
    b.sheets.RepairLog.rows.splice(1, 1);                          // deleted on another phone
    const n = b.counts().RepairLog;
    await page.locator('#repairHistList .h-item', { hasText: 'battery panasonic' }).locator('[aria-label=Delete]').click(); await synced();
    await page.waitForFunction(() => !document.getElementById('repairHistList').textContent.includes('battery'));
    assert.equal(b.counts().RepairLog, n - 1);
    assert.ok(!b.sheets.RepairLog.rows.some(r => r[2] === 'battery panasonic'));
    step('delete hits the right record after the sheet changed elsewhere; text is shown as text');

    await page.click('#nb-Stats');
    const stats = await text('#statsContent');
    for (const t of [/per km/i, /2026 forecast/i, /Last 5 tanks/i, /76,433 km/]) assert.match(stats, t);
    await shot('stats');
    const odd = await page.locator('#statsContent [aria-label="It\'s right"]').count();
    await page.locator('#statsContent [aria-label="It\'s right"]').last().click();
    assert.equal(await page.locator('#statsContent [aria-label="It\'s right"]').count(), odd - 1);
    await page.locator('#statsContent .h-item', { hasText: '76,433' }).locator('[aria-label=Edit]').click();
    await page.fill('#ef-km', '73455'); await page.click('text=Save Changes'); await synced();
    await page.waitForFunction(() => !document.getElementById('statsContent').textContent.includes('76,433 km'));
    step('stats, and the data check: accept one entry, correct another');

    await page.click('.gear-btn');
    assert.match(await text('#automationInfo'), /Email alerts: off[\s\S]*setupAutomation/);
    await page.evaluate(() => hideSettings());
    b.context.setupAutomation();
    await page.click('#nb-Dashboard'); await page.click('text=Sync with Google Sheets'); await synced();
    await page.click('.gear-btn');
    await page.click('text=Back up now'); await synced();
    assert.equal(b.files.length, 2);
    await shot('settings');
    step('settings show alerts and backup, and "Back up now" works');

    const wide = await page.evaluate(() => document.documentElement.scrollWidth);
    assert.ok(wide <= 390, `page is ${wide}px wide`);
    assert.deepEqual(errors, []);
    step('no page errors, nothing wider than the phone');
  } finally { await browser.close(); srv.close(); }
})().catch(e => { console.error('✗ ' + e.stack); process.exit(1); });
