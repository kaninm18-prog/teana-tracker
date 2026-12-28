// ═══════════════════════════════════════════════════════════════════
//  CONFIG & STATE
// ═══════════════════════════════════════════════════════════════════
function cfg(k,v){ if(v!==undefined) localStorage.setItem(k,v); return localStorage.getItem(k)||''; }
function stored(k,fallback){ try{ return JSON.parse(localStorage.getItem('teana-'+k))||fallback; }catch{ return fallback; } }
function store(k,v){ try{ localStorage.setItem('teana-'+k,JSON.stringify(v)); return true; }catch{ return false; } }

// raw   the sheets as last read, kept on the phone so the app opens at once
// queue entries saved here but not yet in Google Sheets: {id, action, sheet, row, label, error}
let raw = null, meta = null, queue = [];
let data = parseData({}), odo = [], editCtx = null;
const today = () => toYmd(new Date());

// ═══════════════════════════════════════════════════════════════════
//  APPS SCRIPT API
// ═══════════════════════════════════════════════════════════════════
// A failure to reach Google has .offline set; an answer that says no does not.
async function gsFetch(url, opts) {
  const ctl = new AbortController(), timer = setTimeout(()=>ctl.abort(), 45000);
  let j;
  try { j = await (await fetch(url, {...opts, signal:ctl.signal})).json(); }
  catch { throw Object.assign(new Error("Can't reach Google Sheets"), {offline:true}); }
  finally { clearTimeout(timer); }
  if(j.error) throw new Error(/Unknown action|Sheet not found: (null|undefined)/.test(j.error) ? 'The backend is older than the app — wait for the deploy, then try again' : j.error);
  return j;
}
const gsReadAll = () => gsFetch(`${cfg('scriptUrl')}?s=${encodeURIComponent(cfg('secret'))}&action=all`);
const gsPost = payload => gsFetch(cfg('scriptUrl'), { method:'POST', body:new URLSearchParams({ s:cfg('secret'), data:JSON.stringify(payload) }) });

// ═══════════════════════════════════════════════════════════════════
//  SYNC
// ═══════════════════════════════════════════════════════════════════
let syncing = null, syncAgain = false;
// One sync at a time; a call during a sync runs another one after it, so it can't miss a change
function syncAll(quiet) {
  if(syncing){ syncAgain = true; return syncing; }
  syncing = (async()=>{
    let ok;
    do { syncAgain = false; ok = await syncOnce(quiet); } while(syncAgain);
    return ok;
  })().finally(()=>{ syncing = null; });
  return syncing;
}
async function syncOnce(quiet) {
  setSyncState('syncing','Syncing…'); if(!quiet) toast('Syncing…');
  try {
    await sendQueue();
    const j = await gsReadAll();
    raw = j.data; meta = j.meta;
    store('cache', {data:raw, meta, at:Date.now()});
    rebuild();
    setSyncState('ok','Synced '+fmtTime(new Date()));
    if(!quiet) toast('✅ Sync complete');
    return true;
  } catch(e) {
    rebuild();
    setSyncState('err', e.offline ? 'Offline' : 'Sync failed');
    if(!quiet || !e.offline) toast((e.offline?'📴 ':'❌ ')+e.message);
    return false;
  }
}
// Sends waiting entries in order. An entry leaves the queue only once Google has confirmed it;
// its id stops the backend saving it twice when only the reply was lost.
async function sendQueue() {
  for(const q of queue.slice()) {
    if(!queue.includes(q)) continue;                      // removed by the user meanwhile
    try { await gsPost({action:q.action, sheet:q.sheet, row:q.row, id:q.id}); }
    catch(e) { if(!e.offline){ q.error = e.message; store('queue',queue); } throw e; }
    queue = queue.filter(x=>x!==q); store('queue',queue);
    if(raw && raw[q.sheet]) { raw[q.sheet].push(q.row); store('cache',{...stored('cache',{}), data:raw}); }
  }
}
function setSyncState(s,txt) {
  document.getElementById('syncDot').className='dot'+(s==='ok'?' ok':s==='err'?' err':' spin-dot');
  document.getElementById('syncTxt').textContent=txt;
}

// Saved data + waiting entries → what the screens show
function rebuild() {
  data = parseData(raw||{});
  for(const q of queue) {
    const extra = parseData({[q.sheet]:[[],q.row]});
    for(const k of Object.keys(extra)) for(const r of extra[k]) { r.gsRow=null; r.pending=q.id; data[k].push(r); }
  }
  // A service still waiting to be sent already counts as done
  for(const m of data.maint.filter(m=>m.pending)) {
    const iv = data.intervals.find(i=>i.name===m.service);
    if(iv && m.km>=iv.lastKM) { iv.lastKM=m.km; if(m.date>iv.lastDate) iv.lastDate=m.date; }
  }
  odo = cleanOdometer(data);
  renderAll();
}

// ═══════════════════════════════════════════════════════════════════
//  RENDER ALL
// ═══════════════════════════════════════════════════════════════════
const $ = id => document.getElementById(id);
const baht = n => '฿'+fmtNum(n);
const currentKM = () => odo.length ? odo[odo.length-1].km : 0;

function renderAll() {
  const km = currentKM();
  $('kmPill').textContent = km ? fmtNum(km)+' km' : '— km';
  const status = allStatus(data, today());
  renderPending();
  renderQuickStats();
  renderReminderStatus(status.reminders);
  renderSvcStatus(status.services);
  renderFuelHistory();
  renderMaintHistory();
  renderRepairHistory();
  renderStats();
  rebuildDropdown();
  renderIntervalsList();
  renderRemindersList();
  renderAutomation();
  renderHints();
}

function renderPending() {
  $('pendingBox').innerHTML = queue.length ? `<strong>⏳ ${queue.length} ${queue.length===1?'entry':'entries'} waiting to be sent</strong>
    ${queue.map(q=>`<div class="pending-row"><span>${esc(q.label)}${q.error?'<br><small>❌ '+esc(q.error)+'</small>':''}</span>
      <button class="icon-btn" aria-label="Discard" onclick="discardPending('${q.id}')">🗑️</button></div>`).join('')}
    <button class="mini-btn" style="margin-top:8px" onclick="syncAll()">Send now</button>` : '';
}
function discardPending(id) {
  if(syncing){ toast('Sending now — try again in a moment'); return; }
  if(!confirm('Discard this entry? It has not been saved to Google Sheets.')) return;
  queue = queue.filter(q=>q.id!==id); store('queue',queue); rebuild();
}

// ── Quick stats cards ──
function renderQuickStats() {
  const km = currentKM(), segs = fuelSegments(data,odo), kml = avgKml(segs.slice(-5));
  $('qs-km').textContent = km ? fmtNum(km) : '—';
  $('qs-kml').textContent = kml ? kml.toFixed(1) : '—';
  const c = yearCost(data, today().slice(0,4)).total;
  $('qs-year').textContent = c ? '฿'+(c<10000?fmtNum(c):Math.round(c/1000)+'k') : '—';
}

// ── What is due ──
function renderReminderStatus(list) {
  $('reminderStatus').innerHTML = list.length ? list.map(s=>`<div class="svc-item">
      <div><div class="svc-name">${esc(s.name)}${s.item.pending?' ⏳':''}</div>
      <div class="svc-meta">Due ${fmtDate(s.dueDate)}${s.item.note?' · '+esc(s.item.note):''}</div></div>
      <div class="svc-right"><span class="badge ${s.level}">${dueText(s)||'No date'}</span>
      ${s.level!=='ok'&&s.item.gsRow?`<button class="mini-btn" onclick="renewReminder(${s.item.gsRow})">✓ Done</button>`:''}</div>
    </div>`).join('')
    : `<div class="note" style="margin:0 0 10px">Keep track of road tax, พ.ร.บ., insurance and inspection dates.</div>
       <button class="btn btn-outline" onclick="showSettings();$('addReminderCard').scrollIntoView()">➕ Add a renewal</button>`;
}
function renderSvcStatus(list) {
  $('svcList').innerHTML = list.length ? list.map(s=>{
    const iv=s.item, every=[iv.km?fmtNum(iv.km)+' km':'', iv.months?iv.months+' months':''].filter(Boolean).join(' or ');
    const est=s.estDays===null?'':` (~${s.estDays<30?s.estDays+'d':Math.round(s.estDays/30)+'mo'})`;
    return `<div class="svc-item">
      <div><div class="svc-name">${esc(s.name)}</div>
      <div class="svc-meta">Every ${every||'—'} · Last: ${fmtNum(iv.lastKM)} km${iv.months?(s.lastDate?', '+fmtDate(s.lastDate):', date not known'):''}</div></div>
      <span class="badge ${s.level}" style="white-space:normal;text-align:right">${dueText(s).replace(' km left',' km left'+est)||'—'}</span>
    </div>`;
  }).join('') : '<div class="empty">Sync to load service data</div>';
}

// ── History lists ──
const byNewest = (a,b) => a.date<b.date?1:a.date>b.date?-1:b.km-a.km;
function actions(r) {
  return r.pending ? '<div class="h-actions" title="Waiting to be sent">⏳</div>' : `<div class="h-actions">
      <button class="icon-btn" aria-label="Edit" onclick="openEdit('${r.type}',${r.gsRow})">✏️</button>
      <button class="icon-btn" aria-label="Delete" onclick="openDelete('${r.type}',${r.gsRow})">🗑️</button></div>`;
}
function histList(id, list, empty, name, metaText, cost) {
  $(id).innerHTML = list.length ? [...list].sort(byNewest).map(r=>`<div class="h-item">
      <div class="h-info"><div class="h-name">${name(r)}</div><div class="h-meta">${metaText(r)}</div></div>
      <div class="h-cost">${cost(r)?baht(cost(r)):''}</div>${actions(r)}
    </div>`).join('') : `<div class="empty">${empty}</div>`;
}
function renderFuelHistory() {
  const kml={}; fuelSegments(data,odo).forEach(s=>{ if(s.gsRow) kml[s.gsRow]=s.kml.toFixed(1); });
  histList('fuelHistList', data.fuel, 'No fuel entries yet',
    f=>fmtDate(f.date)+(kml[f.gsRow]?` <span style="background:#e3f2fd;color:#1565c0;border-radius:20px;padding:2px 7px;font-size:11px;font-weight:700">${kml[f.gsRow]} km/L</span>`:''),
    f=>`${fmtNum(f.km)} km · ${f.liters}L${f.full?'':' (part fill)'} · ฿${f.ppl.toFixed(2)}/L`, f=>f.price);
}
function renderMaintHistory() {
  histList('maintHistList', data.maint, 'No maintenance entries yet', m=>esc(m.service)||'—',
    m=>`${fmtDate(m.date)} · ${fmtNum(m.km)} km${m.desc&&m.desc!==m.service?' · '+esc(m.desc):''}`, m=>m.cost);
}
function renderRepairHistory() {
  histList('repairHistList', data.repair, 'No repair entries yet', r=>esc(r.desc)||'—',
    r=>`${fmtDate(r.date)} · ${fmtNum(r.km)} km${r.shop?' · '+esc(r.shop):''}`, r=>r.cost);
}

// ── Form helpers: last reading and the shops used most ──
function renderHints() {
  const last=odo[odo.length-1];
  ['f','m','r'].forEach(k=>{
    $(k+'Hint').textContent = last ? `Last reading: ${fmtNum(last.km)} km on ${fmtDate(last.date)}` : '';
    $(k+'KM').placeholder = last ? String(last.km) : '77000';
  });
  const n={}; data.repair.forEach(r=>{ const s=r.shop.trim(); if(s) n[s]=(n[s]||0)+1; });
  $('shopList').innerHTML = Object.keys(n).sort((a,b)=>n[b]-n[a]).map(s=>`<option value="${esc(s)}">`).join('');
}
function rebuildDropdown() {
  const sel=$('mType'), cur=sel.value;
  sel.innerHTML='<option value="">Select service…</option>'+data.intervals.map(iv=>`<option value="${esc(iv.name)}">${esc(iv.name)}</option>`).join('');
  if(cur) sel.value=cur;
}

// ── Settings lists ──
function settingRow(r, title, desc) {
  return `<div class="setting-row" style="display:flex;justify-content:space-between;align-items:center">
      <div><div class="setting-label">${esc(title)}</div><div class="setting-desc">${desc}</div></div>${actions(r)}</div>`;
}
function renderIntervalsList() {
  $('intervalsList').innerHTML = data.intervals.map(iv=>settingRow(iv, iv.name,
    `Every ${[iv.km?fmtNum(iv.km)+' km':'', iv.months?iv.months+' months':''].filter(Boolean).join(' or ')||'—'} · Last: ${fmtNum(iv.lastKM)} km`)).join('') || '<p class="empty">Sync to load…</p>';
}
function renderRemindersList() {
  $('remindersList').innerHTML = data.reminders.map(r=>settingRow(r, r.name,
    `Due ${fmtDate(r.due)} · ${r.months?'every '+r.months+' months':'once'}${r.note?' · '+esc(r.note):''}`)).join('') || '<p class="empty">None yet. Add one below.</p>';
}
function renderAutomation() {
  if(!meta) return;
  $('automationInfo').innerHTML = `
    <div class="setting-row"><div class="setting-label">Email alerts: ${meta.on?'on':'off'}</div>
      <div class="setting-desc">${meta.on?'Checked every morning. Last check: '+(fmtDate(meta.lastCheck)):'To turn on alerts and weekly backups, run setupAutomation once in the Apps Script editor.'}</div></div>
    <div class="setting-row"><div class="setting-label">Last backup: ${meta.lastBackup?fmtDate(meta.lastBackup):'none yet'}</div>
      <div class="setting-desc">Saved in "Teana Tracker Backups" in your Google Drive${meta.on?' every Sunday; the newest 12 are kept':''}.</div></div>
    ${meta.on?'<button class="btn btn-outline" style="margin-top:10px" onclick="backUpNow()">☁️ Back up now</button>':''}`;
}
async function backUpNow() {
  toast('Backing up…');
  try { await gsPost({action:'backup'}); await syncAll(true); toast('✅ Backup saved to Google Drive'); } catch(e){ toast('❌ '+e.message); }
}

// ═══════════════════════════════════════════════════════════════════
//  STATS
// ═══════════════════════════════════════════════════════════════════
const bar = (label,cls,pct,txt,w) => `<div class="bar-row"><div class="bar-label"${w?` style="font-size:11px;width:${w}px"`:''}>${label}</div>
    <div class="bar-track"><div class="bar-fill ${cls}" style="width:${Math.round(pct)}%">${txt}</div></div></div>`;
const box = (val,lbl) => `<div class="cost-item"><div class="cost-item-val">${val}</div><div class="cost-item-lbl">${lbl}</div></div>`;

function renderStats() {
  const el=$('statsContent');
  if(!data.fuel.length&&!data.maint.length&&!data.repair.length){ el.innerHTML='<div class="empty" style="padding:40px">Sync to load stats</div>'; return; }
  const now=today(), curYr=+now.slice(0,4);
  const yrs=[0,1,2,3,4].map(n=>({yr:curYr-n,...yearCost(data,curYr-n)})).filter(y=>y.total>0);
  const maxTotal=Math.max(...yrs.map(y=>y.total),1), thisYr=yearCost(data,curYr), run=runningCost(data,odo,now);
  const segs=fuelSegments(data,odo), recent=segs.slice(-8), maxKML=Math.max(...recent.map(s=>s.kml),1);
  const prices=[];
  for(let i=5;i>=0;i--) {
    const key=addMonths(now.slice(0,7)+'-01',-i).slice(0,7), fills=data.fuel.filter(f=>f.date.startsWith(key)&&f.ppl>0);
    if(fills.length) prices.push({mon:key.slice(5),ppl:fills.reduce((s,f)=>s+f.ppl,0)/fills.length});
  }
  const maxPPL=Math.max(...prices.map(p=>p.ppl),1);

  el.innerHTML=`
    <div class="card">
      <div class="card-title">This Year (${curYr})</div>
      <div class="cost-breakdown">${box(baht(thisYr.fuel),'Fuel')}${box(baht(thisYr.maint),'Service')}${box(baht(thisYr.repair),'Repair')}${box(baht(thisYr.total),'Total')}</div>
    </div>
    ${run?`<div class="card">
      <div class="card-title">Running Cost (last 12 months)</div>
      <div class="cost-breakdown">${box(run.perKm?'฿'+run.perKm.toFixed(2):'—','per km')}${box(baht(run.perMonth),'per month')}${box(baht(run.forecast),curYr+' forecast')}</div>
      <div class="note">${baht(run.cost.total)} over ${fmtNum(run.km)} km. Fuel, service and repairs only. The forecast is this year so far plus the daily average for the days left.</div>
    </div>`:''}
    <div class="card">
      <div class="card-title">Total Cost by Year</div>
      ${yrs.map(y=>bar(y.yr,'total',y.total/maxTotal*100,y.total/maxTotal>.25?baht(y.total):'')).join('')||'<div class="empty">No costs in the last 5 years</div>'}
    </div>
    <div class="card">
      <div class="card-title">Fuel Efficiency (km/L)</div>
      <div class="cost-breakdown" style="margin-bottom:12px">${box(segs.length?avgKml(segs.slice(-5)).toFixed(1):'—','Last 5 tanks')}${box(segs.length?avgKml(segs).toFixed(1):'—','All time')}</div>
      ${recent.map(s=>bar(fmtDateShort(s.date),'fuel',s.kml/maxKML*100,s.kml.toFixed(1),50)).join('')}
      <div class="note">Measured from full tank to full tank. Older entries count as full from 30 litres.</div>
    </div>
    ${prices.length>=2?`<div class="card">
      <div class="card-title">Avg Fuel Price (฿/L)</div>
      ${prices.map(p=>bar(p.mon,'maint',p.ppl/maxPPL*100,'฿'+p.ppl.toFixed(2))).join('')}
    </div>`:''}
    ${issuesCard(now)}
    <div class="card">
      <div class="card-title">All-Time Summary</div>
      <div class="cost-breakdown">${box(data.fuel.length,'Fill-ups')}${box(data.maint.length,'Services')}${box(data.repair.length,'Repairs')}${box(currentKM()?fmtNum(currentKM()):'—','Total KM')}</div>
    </div>`;
}

// ── Data check ──
let shownIssues=[];
function issuesCard(now) {
  const hidden=stored('issuesOk',[]);
  shownIssues=dataIssues(data,odo,now).filter(i=>i.gsRow&&!hidden.includes(i.key));
  const names={fuel:'⛽ Fuel',maint:'🔧 Service',repair:'🛠️ Repair'};
  return `<div class="card"><div class="card-title">Data Check</div>
    ${shownIssues.length?`<div class="note" style="margin:0 0 6px">${shownIssues.length} ${shownIssues.length===1?'entry looks':'entries look'} odd. Fix it, or tap ✓ if it's right.</div>`+
      shownIssues.map((x,n)=>`<div class="h-item"><div class="h-info"><div class="h-name">${names[x.type]} · ${fmtDate(x.date)} · ${fmtNum(x.km)} km</div>
        <div class="h-meta">${esc(x.text)}</div></div><div class="h-actions">
        <button class="icon-btn" aria-label="Edit" onclick="openEdit('${x.type}',${x.gsRow})">✏️</button>
        <button class="icon-btn" aria-label="It's right" onclick="acceptIssue(${n})">✓</button></div></div>`).join('')
      :'<div class="note" style="margin:0">✅ Nothing looks wrong.</div>'}</div>`;
}
function acceptIssue(n) { store('issuesOk',[...stored('issuesOk',[]),shownIssues[n].key]); renderStats(); }

// ═══════════════════════════════════════════════════════════════════
//  EDIT & DELETE
// ═══════════════════════════════════════════════════════════════════
const SHEETS = {fuel:'FuelLog', maint:'MaintenanceLog', repair:'RepairLog', interval:'ServiceIntervals', reminder:'Reminders'};
function findEntry(type,gsRow) {
  return {fuel:data.fuel,maint:data.maint,repair:data.repair,interval:data.intervals,reminder:data.reminders}[type].find(e=>e.gsRow===gsRow);
}
const field = (label,id,type,value,attrs='') => `<div class="form-group"><label>${label}</label><input type="${type}" id="${id}" value="${esc(value)}" ${attrs}></div>`;
const NUM='inputmode="numeric"', DEC='step="0.01" inputmode="decimal"';

function openEdit(type, gsRow) {
  const e = findEntry(type, gsRow);
  if(!e){ toast('Entry not found — try syncing'); return; }
  editCtx = {type, gsRow, expect:e.raw};
  $('editTitle').textContent = {fuel:'Edit Fuel Entry', maint:'Edit Maintenance', repair:'Edit Repair', interval:'Edit Service Interval', reminder:'Edit Renewal'}[type];
  const top = field('Date','ef-date','date',e.date)+field('KM','ef-km','number',e.km,NUM);
  let html;
  if(type==='fuel') html = top+`<div class="row2">${field('Liters','ef-liters','number',e.liters,DEC+' oninput="editCalcPPL()"')}${field('Total Price (฿)','ef-price','number',e.price,DEC+' oninput="editCalcPPL()"')}</div>`+
      field('Price/L (auto)','ef-ppl','number',e.ppl,'readonly')+`<div class="form-group"><label class="tick"><input type="checkbox" id="ef-full"${e.full?' checked':''}>Filled to full</label></div>`;
  else if(type==='maint') {
    const types=data.intervals.map(iv=>iv.name); if(e.service&&!types.includes(e.service)) types.unshift(e.service);
    html = top+`<div class="form-group"><label>Service Type</label><select id="ef-type"><option value="">Select…</option>${types.map(t=>`<option value="${esc(t)}"${t===e.service?' selected':''}>${esc(t)}</option>`).join('')}</select></div>`+
      field('Description','ef-desc','text',e.desc)+field('Cost (฿)','ef-cost','number',e.cost||'',DEC);
  } else if(type==='repair') html = top+field('Description','ef-desc','text',e.desc)+
      `<div class="row2">${field('Cost (฿)','ef-cost','number',e.cost||'',DEC)}${field('Shop','ef-shop','text',e.shop,'list="shopList"')}</div>`;
  else if(type==='interval') html = field('Service Name','ef-type','text',e.name)+
      `<div class="row2">${field('Every (km)','ef-intKM','number',e.km||'',NUM)}${field('Or every (months)','ef-months','number',e.months||'',NUM)}</div>`+
      `<div class="row2">${field('Last done (km)','ef-lastKM','number',e.lastKM||'',NUM)}${field('Last done (date)','ef-lastDate','date',e.lastDate)}</div>`;
  else html = field('Name','ef-type','text',e.name)+`<div class="row2">${field('Due Date','ef-date','date',e.due)}${field('Repeats every (months)','ef-months','number',e.months||'',NUM)}</div>`+field('Note','ef-desc','text',e.note);
  $('editFormFields').innerHTML=html;
  $('editModal').classList.add('open');
}
function editCalcPPL() {
  const p=num('ef-price'), l=num('ef-liters');
  $('ef-ppl').value=(p&&l)?(p/l).toFixed(4):'';
}
function closeEdit() { $('editModal').classList.remove('open'); editCtx=null; }
function closeEditIfBg(e){ if(e.target===$('editModal')) closeEdit(); }

function editedValues(type) {
  if(type==='interval') {
    if(!txt('ef-type')||(!num('ef-intKM')&&!num('ef-months'))) return 'Enter a name and an interval in km or months';
    return [txt('ef-type'),num('ef-intKM')||'',num('ef-lastKM'),num('ef-months')||'',txt('ef-lastDate')];
  }
  if(type==='reminder') {
    if(!txt('ef-type')||!txt('ef-date')) return 'Name and due date are required';
    return [txt('ef-type'),txt('ef-date'),num('ef-months')||'',txt('ef-desc')];
  }
  const date=txt('ef-date'), km=num('ef-km');
  if(!date||!km) return 'Date and KM are required';
  if(type==='fuel') {
    const liters=num('ef-liters'), price=num('ef-price');
    if(!liters||!price) return 'Liters and price are required';
    return [date,km,liters,price,+(price/liters).toFixed(4),$('ef-full').checked];
  }
  return type==='maint' ? [date,km,txt('ef-type'),txt('ef-desc'),num('ef-cost')] : [date,km,txt('ef-desc'),num('ef-cost'),txt('ef-shop')];
}
async function saveEdit() {
  if(!editCtx) return;
  const {type,gsRow,expect}=editCtx, values=editedValues(type);
  if(typeof values==='string'){ toast(values); return; }
  await change({action:'updateRow', sheet:SHEETS[type], row:gsRow, expect, values}, 'Entry updated!');
}
function openDelete(type, gsRow) { const e=findEntry(type,gsRow); if(!e) return; editCtx={type,gsRow,expect:e.raw}; confirmDelete(); }
async function confirmDelete() {
  if(!editCtx) return;
  const {type,gsRow,expect}=editCtx;
  if(!confirm('Delete this entry? This cannot be undone.')) return;
  await change({action:'deleteRow', sheet:SHEETS[type], row:gsRow, expect}, 'Entry deleted');
}
// Changes to saved rows need a connection: they are checked against the sheet as it is now
let changing=false;
async function change(payload, done) {
  if(changing) return false;
  changing=true;
  try {
    toast('Saving…');
    await gsPost(payload);
    closeEdit();
    await syncAll(true);
    toast('✅ '+done);
    return true;
  } catch(e) {
    toast('❌ '+(e.offline?"Can't reach Google Sheets. Check the entry after the next sync.":e.message));
    if(!e.offline) syncAll(true);
    return false;
  } finally { changing=false; }
}
async function renewReminder(gsRow) {
  const r=findEntry('reminder',gsRow);
  if(!r) return;
  if(!r.months) {
    if(confirm(`"${r.name}" does not repeat. Remove it?`)) await change({action:'deleteRow',sheet:'Reminders',row:gsRow,expect:r.raw},'Removed');
    return;
  }
  const next=nextDue(r,today());
  if(confirm(`"${r.name}" done? The next due date will be ${fmtDate(next)}.`))
    await change({action:'updateRow',sheet:'Reminders',row:gsRow,expect:r.raw,values:[r.name,next,r.months,r.note]},'Next due '+fmtDate(next));
}

// ═══════════════════════════════════════════════════════════════════
//  ADD FORMS
// ═══════════════════════════════════════════════════════════════════
const num = id => parseFloat($(id).value)||0;
const txt = id => ($(id).value||'').trim();
function calcPPL() { const p=num('fPrice'), l=num('fLiters'); $('fPPL').value=(p&&l)?(p/l).toFixed(4):''; }

// Saved on the phone first, then sent, so an entry is never lost to a bad signal
async function addEntry(action, sheet, row, label, clear) {
  const q={id:Date.now().toString(36)+Math.random().toString(36).slice(2,7), action, sheet, row, label};
  queue.push(q);
  if(!store('queue',queue)){ queue.pop(); toast("❌ This phone's storage is full — nothing was saved"); return; }
  clear(); rebuild();
  toast('Saving…');
  await syncAll(true);
  if(!queue.includes(q)) toast('✅ Saved!');
  else toast(q.error?'❌ '+q.error:'📴 Saved on this phone. It will be sent when you are online.');
}
function looksRight(entry) {
  const w=checkEntry(entry,odo,today());
  return !w.length || confirm('Please check:\n\n• '+w.join('\n• ')+'\n\nSave anyway?');
}
function resetForm(ids, dateId) { ids.forEach(id=>{$(id).value='';}); if(dateId) $(dateId).value=today(); }

function addFuel() {
  const date=txt('fDate'),km=num('fKM'),liters=num('fLiters'),price=num('fPrice');
  if(!date||!km||!liters||!price){toast('Please fill in all fields');return;}
  if(!looksRight({date,km,liters,price})) return;
  return addEntry('append','FuelLog',[date,km,liters,price,+(price/liters).toFixed(4),$('fFull').checked],`⛽ ${fmtDate(date)} · ${liters}L · ${baht(price)}`,
    ()=>{ resetForm(['fKM','fLiters','fPrice','fPPL'],'fDate'); $('fFull').checked=true; });
}
function addMaintenance() {
  const date=txt('mDate'),km=num('mKM'),type=$('mType').value;
  if(!date||!km||!type){toast('Please fill Date, KM and Service Type');return;}
  if(!looksRight({date,km})) return;
  return addEntry('logService','MaintenanceLog',[date,km,type,txt('mDesc'),num('mCost')],`🔧 ${fmtDate(date)} · ${type}`,
    ()=>resetForm(['mKM','mDesc','mCost','mType'],'mDate'));
}
function addRepair() {
  const date=txt('rDate'),km=num('rKM'),desc=txt('rDesc');
  if(!date||!km||!desc){toast('Please fill Date, KM and Description');return;}
  if(!looksRight({date,km})) return;
  return addEntry('append','RepairLog',[date,km,desc,num('rCost'),txt('rShop')],`🛠️ ${fmtDate(date)} · ${desc}`,
    ()=>resetForm(['rKM','rDesc','rCost','rShop'],'rDate'));
}
function addInterval() {
  const type=txt('newIntType'),km=num('newIntKM'),months=num('newIntMonths');
  if(!type||(!km&&!months)){toast('Enter a name and an interval in km or months');return;}
  return addEntry('append','ServiceIntervals',[type,km||'',num('newIntLastKM'),months||'',''],`Interval: ${type}`,
    ()=>resetForm(['newIntType','newIntKM','newIntLastKM','newIntMonths']));
}
function addReminder() {
  const name=txt('newRemName'),due=txt('newRemDue');
  if(!name||!due){toast('Name and due date are required');return;}
  return addEntry('append','Reminders',[name,due,num('newRemMonths')||'',txt('newRemNote')],`Renewal: ${name}`,
    ()=>{ resetForm(['newRemName','newRemDue','newRemNote']); $('newRemMonths').value=12; });
}

// ═══════════════════════════════════════════════════════════════════
//  NAVIGATION
// ═══════════════════════════════════════════════════════════════════
function goTab(name) {
  document.querySelectorAll('.page').forEach(p=>p.classList.remove('active'));
  document.querySelectorAll('.nav-btn').forEach(b=>b.classList.remove('active'));
  $('page'+name).classList.add('active');
  $('nb-'+name).classList.add('active');
  $('hTitle').textContent={Dashboard:'Teana Tracker',Fuel:'Fuel',Maintenance:'Service',Repair:'Repair',Stats:'Analytics'}[name];
}
function switchSub(tab, pane) {
  ['Add','History'].forEach(p=>{
    $(tab+p).classList.toggle('active',p===pane);
    $('st-'+tab+p).classList.toggle('active',p===pane);
  });
}
function showSettings() { $('settingsOverlay').classList.add('open'); }
function hideSettings() { $('settingsOverlay').classList.remove('open'); }

// ═══════════════════════════════════════════════════════════════════
//  SETUP & SETTINGS
// ═══════════════════════════════════════════════════════════════════
function saveSetup() {
  const url=txt('setupUrl'), secret=txt('setupSecret');
  if(!url||!secret){toast('Please enter both the URL and secret');return;}
  if(url!==cfg('scriptUrl')){ raw=null; meta=null; localStorage.removeItem('teana-cache'); }   // another sheet
  cfg('scriptUrl',url); cfg('secret',secret);
  launchApp();
}
function reconnect(){ hideSettings(); $('screenMain').style.display='none'; $('screenSetup').style.display='block'; }
function savePath(){ cfg('filePath',$('pathInput').value.trim()); toast('Saved'); }

function launchApp() {
  $('screenSetup').style.display='none';
  $('screenMain').style.display='block';
  ['fDate','mDate','rDate'].forEach(id=>{ $(id).value=today(); });
  $('settingUrl').textContent=(cfg('scriptUrl')||'—').replace(/(.{50}).*/,'$1…');
  $('pathInput').value=cfg('filePath')||'Car/Maintenance/CarTracking_Teana.xlsx';
  const cache=stored('cache',null);
  queue=stored('queue',[]);
  if(cache&&cache.data){ raw=cache.data; meta=cache.meta; $('hSub').textContent='Fuel, service and repairs'; }
  if(raw||queue.length) rebuild();
  return syncAll(true).then(ok=>{ if(ok) $('hSub').textContent='Fuel, service and repairs'; });
}

// ═══════════════════════════════════════════════════════════════════
//  UTILS
// ═══════════════════════════════════════════════════════════════════
const MONTHS=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
function fmtDate(d){ if(!isYmd(d)) return d?esc(d):'—'; const p=d.split('-'); return `${+p[2]} ${MONTHS[p[1]-1]} ${p[0].slice(2)}`; }
function fmtDateShort(d){ return isYmd(d)?`${+d.slice(5,7)}/${d.slice(2,4)}`:''; }
function fmtTime(d){return d.toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'});}
function esc(v){return String(v==null?'':v).replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/'/g,'&#39;').replace(/</g,'&lt;').replace(/>/g,'&gt;');}
function toast(msg){const el=$('toast');el.textContent=msg;el.classList.add('show');clearTimeout(el._t);el._t=setTimeout(()=>el.classList.remove('show'),3500);}

// ═══════════════════════════════════════════════════════════════════
//  BOOT
// ═══════════════════════════════════════════════════════════════════
const connected = () => cfg('scriptUrl')&&cfg('secret')&&$('screenMain').style.display!=='none';
window.addEventListener('load',()=>{
  if(cfg('scriptUrl')&&cfg('secret')) launchApp();
  else $('screenSetup').style.display='block';
  if('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(()=>{});
});
window.addEventListener('online',()=>{ if(connected()) syncAll(true); });
document.addEventListener('visibilitychange',()=>{ if(!document.hidden&&connected()&&queue.length) syncAll(true); });
