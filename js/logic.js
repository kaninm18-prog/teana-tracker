// Calculations shared by the app (loaded by index.html) and the backend (the deploy copies this file into
// the Apps Script project, for the email alerts). No page or Google calls here, and plain ES5.
// Dates are 'yyyy-MM-dd' text everywhere, so time zones can't move a record to another day.

// ── Dates ──
function pad2(n) { return (n < 10 ? '0' : '') + n; }
function toYmd(v) {
  if (v === null || v === undefined || v === '') return '';
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  var d = new Date(v);
  if (isNaN(d.getTime())) return String(v);
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}
function isYmd(s) { return /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(dayNum(s)); }
function dayNum(s) { var p = String(s).split('-'); return Date.UTC(+p[0], +p[1] - 1, +p[2]) / 86400000; }
function daysBetween(a, b) { return dayNum(b) - dayNum(a); }
function fromDayNum(n) { var d = new Date(n * 86400000); return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate()); }
function addMonths(s, n) {
  var p = s.split('-'), m = +p[1] - 1 + n, y = +p[0] + Math.floor(m / 12);
  m = ((m % 12) + 12) % 12;
  var last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return y + '-' + pad2(m + 1) + '-' + pad2(Math.min(+p[2], last));
}

// ── Sheet rows → records. gsRow is the row in the sheet, raw what the sheet holds (sent back when editing). ──
function parseData(data) {
  function rows(name, fn) {
    return (data[name] || []).slice(1).map(function(r, i) {
      if (r.join('') === '') return null;
      var o = fn(r); o.gsRow = i + 2; o.raw = r; return o;
    }).filter(Boolean);
  }
  return {
    fuel: rows('FuelLog', function(r) { return { type: 'fuel', date: toYmd(r[0]), km: +r[1] || 0, liters: +r[2] || 0, price: +r[3] || 0, ppl: +r[4] || 0, full: readFull(r[5], +r[2]) }; }),
    maint: rows('MaintenanceLog', function(r) { return { type: 'maint', date: toYmd(r[0]), km: +r[1] || 0, service: String(r[2]), desc: String(r[3]), cost: +r[4] || 0 }; }),
    repair: rows('RepairLog', function(r) { return { type: 'repair', date: toYmd(r[0]), km: +r[1] || 0, desc: String(r[2]), cost: +r[3] || 0, shop: String(r[4] === undefined ? '' : r[4]) }; }),
    intervals: rows('ServiceIntervals', function(r) { return { type: 'interval', name: String(r[0]), km: +r[1] || 0, lastKM: +r[2] || 0, months: +r[3] || 0, lastDate: toYmd(r[4]) }; }),
    reminders: rows('Reminders', function(r) { return { type: 'reminder', name: String(r[0]), due: toYmd(r[1]), months: +r[2] || 0, note: String(r[3] === undefined ? '' : r[3]) }; })
  };
}
// Records from before the "full tank" tick have no answer: 30 L or more counts as full.
function readFull(v, liters) {
  if (v === true || /^true$/i.test(v)) return true;
  if (v === false || /^false$/i.test(v)) return false;
  return liters >= 30;
}

// ── Odometer ──
// The readings that fit together: the longest run by date where km never drops or jumps impossibly.
// One mistyped km or date is left out instead of spoiling everything after it.
function cleanOdometer(d) {
  var seen = {}, pts = [];
  d.fuel.concat(d.maint, d.repair).forEach(function(r) {
    var k = r.date + '|' + r.km;
    if (r.km > 0 && isYmd(r.date) && !seen[k]) { seen[k] = true; pts.push({ date: r.date, km: r.km, day: dayNum(r.date) }); }
  });
  pts.sort(function(a, b) { return a.day - b.day || a.km - b.km; });
  var len = [], prev = [], best = -1;
  pts.forEach(function(p, i) {
    len[i] = 1; prev[i] = -1;
    for (var j = 0; j < i; j++) {
      var step = p.km - pts[j].km;
      if (step >= 0 && step <= 2000 + 1000 * (p.day - pts[j].day + 1) && len[j] + 1 > len[i]) { len[i] = len[j] + 1; prev[i] = j; }
    }
    if (best < 0 || len[i] > len[best] || (len[i] === len[best] && p.km < pts[best].km)) best = i;
  });
  var out = [];
  for (var k = best; k >= 0; k = prev[k]) out.unshift(pts[k]);
  return out;
}
function kmPerDay(odo) {
  if (odo.length < 2) return 0;
  var last = odo[odo.length - 1], from = odo[0];
  odo.forEach(function(p) { if (p.day <= last.day - 365) from = p; });
  var days = last.day - from.day;
  return days >= 30 ? (last.km - from.km) / days : 0;
}

// ── What is due ──
// level: ok, soon (30 days or 1,000 km), week (7 days), due
function levelOf(days, km) {
  if ((days !== null && days < 0) || (km !== null && km <= 0)) return 'due';
  if (days !== null && days <= 7) return 'week';
  if ((days !== null && days <= 30) || (km !== null && km <= 1000)) return 'soon';
  return 'ok';
}
function serviceStatus(iv, d, odo, today) {
  var cur = odo.length ? odo[odo.length - 1].km : 0, s = { name: iv.name, item: iv, kmLeft: null, daysLeft: null, dueDate: '', estDays: null };
  if (iv.km > 0 && cur) {
    s.nextKM = iv.lastKM + iv.km;
    s.kmLeft = s.nextKM - cur;
    var rate = kmPerDay(odo);
    if (rate > 0 && s.kmLeft > 0) s.estDays = Math.round(s.kmLeft / rate);
  }
  s.lastDate = iv.lastDate;
  if (!s.lastDate) d.maint.forEach(function(m) { if (m.service === iv.name && isYmd(m.date) && m.date > s.lastDate) s.lastDate = m.date; });
  if (iv.months > 0 && isYmd(s.lastDate)) {
    s.dueDate = addMonths(s.lastDate, iv.months);
    s.daysLeft = daysBetween(today, s.dueDate);
  }
  s.level = levelOf(s.daysLeft, s.kmLeft);
  return s;
}
function reminderStatus(r, today) {
  var days = isYmd(r.due) ? daysBetween(today, r.due) : null;
  return { name: r.name, item: r, dueDate: r.due, daysLeft: days, kmLeft: null, level: levelOf(days, null) };
}
function allStatus(d, today) {
  var odo = cleanOdometer(d);
  return {
    services: d.intervals.map(function(iv) { return serviceStatus(iv, d, odo, today); }),
    reminders: d.reminders.map(function(r) { return reminderStatus(r, today); })
      .sort(function(a, b) { return (a.daysLeft === null ? 1e9 : a.daysLeft) - (b.daysLeft === null ? 1e9 : b.daysLeft); })
  };
}
function nextDue(r, today) {
  var n = 1, next = addMonths(r.due, r.months);
  while (next <= today && n < 600) next = addMonths(r.due, r.months * ++n);
  return next;
}
function dueText(s) {
  var t = [];
  if (s.kmLeft !== null) t.push(s.kmLeft > 0 ? fmtNum(s.kmLeft) + ' km left' : 'overdue ' + fmtNum(-s.kmLeft) + ' km');
  if (s.daysLeft !== null) t.push(s.daysLeft > 0 ? s.daysLeft + (s.daysLeft === 1 ? ' day left' : ' days left') : s.daysLeft === 0 ? 'due today' : 'overdue ' + (-s.daysLeft) + (s.daysLeft === -1 ? ' day' : ' days'));
  return t.join(' · ');
}
function fmtNum(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }

// ── Fuel efficiency ──
// Measured from one full tank to the next; partial fills in between add their litres.
// Results outside 5–18 km/L mean a fill-up is missing or mistyped, so they are left out.
function fuelSegments(d, odo) {
  var ok = {};
  odo.forEach(function(p) { ok[p.date + '|' + p.km] = true; });
  var fills = d.fuel.filter(function(f) { return ok[f.date + '|' + f.km] && f.liters > 0; })
    .sort(function(a, b) { return a.km - b.km || (a.date < b.date ? -1 : 1); });
  var out = [], start = null, liters = 0;
  fills.forEach(function(f) {
    liters += f.liters;
    if (!f.full) return;
    if (start) {
      var km = f.km - start.km, v = km / liters;
      if (v >= 5 && v <= 18) out.push({ gsRow: f.gsRow, fill: f, date: f.date, km: km, liters: liters, kml: v });
    }
    start = f; liters = 0;
  });
  return out;
}
function avgKml(segs) {
  var km = 0, l = 0;
  segs.forEach(function(s) { km += s.km; l += s.liters; });
  return l ? km / l : 0;
}

// ── Costs ──
function costBetween(d, from, to) {      // from and to included
  function sum(list, f) { return list.reduce(function(s, r) { return r.date >= from && r.date <= to ? s + (r[f] || 0) : s; }, 0); }
  var c = { fuel: sum(d.fuel, 'price'), maint: sum(d.maint, 'cost'), repair: sum(d.repair, 'cost') };
  c.total = c.fuel + c.maint + c.repair;
  return c;
}
function yearCost(d, y) { return costBetween(d, y + '-01-01', y + '-12-31'); }
// The odometer on a day without a reading, taken evenly between the readings around it
function kmAt(odo, date) {
  var a = null, b = null, day = dayNum(date);
  odo.forEach(function(p) { if (p.day <= day) a = p; else if (!b) b = p; });
  if (!a || !b) return (a || b).km;
  return a.km + (b.km - a.km) * (day - a.day) / (b.day - a.day);
}
// The last 12 months (or since the first record): ฿ per km, average per month, and this year's forecast
function runningCost(d, odo, today) {
  var dates = d.fuel.concat(d.maint, d.repair).map(function(r) { return r.date; }).filter(isYmd).sort();
  if (!dates.length || dates[0] > today) return null;
  var from = fromDayNum(dayNum(addMonths(today, -12)) + 1);
  if (dates[0] > from) from = dates[0];
  var days = daysBetween(from, today) + 1;
  if (days < 30) return null;
  var cost = costBetween(d, from, today), past = odo.filter(function(p) { return p.date <= today; });
  var km = past.length ? past[past.length - 1].km - kmAt(past, from) : 0, y = today.slice(0, 4);
  return {
    cost: cost, km: km, perKm: km > 0 ? cost.total / km : 0, perMonth: cost.total / days * (365 / 12),
    forecast: costBetween(d, y + '-01-01', today).total + cost.total / days * daysBetween(today, y + '-12-31')
  };
}

// ── Data check ──
function around(odo, date) {
  var r = { before: null, after: null };
  odo.forEach(function(p) { if (p.date < date) r.before = p; if (p.date > date && !r.after) r.after = p; });
  return r;
}
function dataIssues(d, odo, today) {
  var ok = {}, out = [], seen = {}, group = {};
  odo.forEach(function(p) { ok[p.date + '|' + p.km] = true; });
  function add(kind, r, text) { out.push({ key: [kind, r.type, r.date, r.km].join('|'), type: r.type, gsRow: r.gsRow, date: r.date, km: r.km, text: text }); }
  d.fuel.concat(d.maint, d.repair).forEach(function(r) {
    var g = r.type + '|' + r.date + '|' + r.km;
    if (!isYmd(r.date) || !r.km) { add('missing', r, 'The date or km is missing'); return; }
    if (r.date > today) add('future', r, 'The date is in the future');
    if (!ok[r.date + '|' + r.km] && !group[g]) {
      var n = around(odo, r.date);
      add('odo', r, "Km doesn't fit the readings around it" + (n.before || n.after ? ': ' : '') +
        [n.before ? fmtNum(n.before.km) + ' km on ' + n.before.date : '', n.after ? fmtNum(n.after.km) + ' km on ' + n.after.date : ''].filter(Boolean).join(', then '));
    }
    group[g] = true;
    if (r.type === 'fuel') {
      var k = g + '|' + r.liters;
      if (seen[k]) add('dup', r, 'This fill-up is in the log twice');
      seen[k] = true;
      if (r.liters > 75 || r.liters <= 0) add('liters', r, fmtNum(r.liters) + ' litres looks wrong');
      else if (r.price / r.liters < 15 || r.price / r.liters > 70) add('price', r, '฿' + (r.price / r.liters).toFixed(2) + ' per litre looks wrong');
    }
  });
  return out.sort(function(a, b) { return a.date < b.date ? 1 : -1; });
}
// Warnings for a record about to be saved
function checkEntry(e, odo, today) {
  var w = [], n = around(odo, e.date);
  if (e.date > today) w.push('The date is in the future.');
  if (n.before && e.km < n.before.km) w.push(fmtNum(e.km) + ' km is lower than ' + fmtNum(n.before.km) + ' km on ' + n.before.date + '.');
  if (n.after && e.km > n.after.km) w.push(fmtNum(e.km) + ' km is higher than ' + fmtNum(n.after.km) + ' km on ' + n.after.date + '.');
  if (n.before && e.km - n.before.km > 2000 + 300 * daysBetween(n.before.date, e.date)) w.push('That is ' + fmtNum(e.km - n.before.km) + ' km more than on ' + n.before.date + '.');
  if (e.liters !== undefined) {
    if (e.liters > 75) w.push(e.liters + ' litres is more than the tank holds.');
    var ppl = e.price / e.liters;
    if (ppl < 15 || ppl > 70) w.push('฿' + ppl.toFixed(2) + ' per litre looks wrong.');
  }
  return w;
}
