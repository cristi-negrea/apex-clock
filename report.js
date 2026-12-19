// Report logic: shifts, tech summary, When I Work job matching. No DOM here.
const CAY_MS = 5 * 3600 * 1000; // Cayman = UTC-5

// Pair punches into shifts for each sub.
function buildShifts(punches, nowMs = Date.now()) {
  const bySub = new Map();
  [...punches].sort((a, b) => new Date(a.at) - new Date(b.at) || a.id - b.id)
    .forEach(p => { if (!bySub.has(p.sub_id)) bySub.set(p.sub_id, []); bySub.get(p.sub_id).push(p); });
  const shifts = [];
  for (const [sub, list] of bySub) {
    let open = null;
    for (const p of list) {
      if (p.kind === 'in') {
        if (open) shifts.push(mk(sub, open, null, 'No clock-out'));
        open = p;
      } else {
        if (open) { shifts.push(mk(sub, open, p, null)); open = null; }
        else shifts.push(mk(sub, null, p, 'No clock-in'));
      }
    }
    if (open) {
      const age = nowMs - new Date(open.at);
      shifts.push(mk(sub, open, null, age < 16 * 3600 * 1000 ? 'Still clocked in' : 'No clock-out'));
    }
  }
  return shifts.sort((a, b) => a.startMs - b.startMs);
}
function mk(sub, pin, pout, flag) {
  const inMs = pin ? new Date(pin.at).getTime() : null, outMs = pout ? new Date(pout.at).getTime() : null;
  const brk = pout?.break_min || 0;
  const gross = inMs && outMs ? (outMs - inMs) / 3.6e6 : null;
  const net = gross == null ? null : Math.max(0, gross - brk / 60);
  const flags = [];
  if (flag) flags.push(flag);
  if (gross != null && gross > 14) flags.push('Over 14h');
  if (pin && pout && pin.tech_id !== pout.tech_id) flags.push('Tech changed');
  if ((pin && pin.edited) || (pout && pout.edited)) flags.push('Edited');
  return {
    sub_id: sub, tech_id: (pin || pout).tech_id, in: pin, out: pout, inMs, outMs,
    startMs: inMs ?? outMs, day: caymanDay(inMs ?? outMs), breakMin: brk, gross, net, flags,
    note: [pin && pin.note, pout && pout.note].filter(Boolean).join(' / ')
  };
}

// Totals per tech per day.
function techSummary(shifts, techName, subName) {
  const m = new Map();
  for (const s of shifts) {
    const k = s.day + '|' + s.tech_id;
    if (!m.has(k)) m.set(k, { day: s.day, tech: techName(s.tech_id), subs: [], hours: 0, issues: 0 });
    const r = m.get(k);
    r.subs.push(subName(s.sub_id) + (s.net != null ? ` (${s.net.toFixed(2)}h)` : ' (?)'));
    r.hours += s.net || 0;
    if (s.flags.some(f => f !== 'Edited')) r.issues++;
  }
  return [...m.values()].sort((a, b) => a.day.localeCompare(b.day) || a.tech.localeCompare(b.tech));
}

// ---------- CSV ----------
function parseCSV(text) {
  const rows = []; let row = [], f = '', q = false;
  text = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
      else f += c;
    } else if (c === '"') q = true;
    else if (c === ',' || c === ';' || c === '\t') {
      // accept the delimiter that the header uses
      if (c === parseCSV._d) { row.push(f); f = ''; } else f += c;
    }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(f); f = ''; if (row.some(x => x.trim() !== '')) rows.push(row); row = [];
    } else f += c;
  }
  row.push(f); if (row.some(x => x.trim() !== '')) rows.push(row);
  return rows.map(r => r.map(x => x.trim()));
}
function detectDelim(text) {
  const first = text.split(/\r?\n/)[0] || '';
  const counts = [',', ';', '\t'].map(d => [d, first.split(d).length]);
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][0];
}
function readCSV(text) { parseCSV._d = detectDelim(text); return parseCSV(text); }
function toCSV(rows) {
  return rows.map(r => r.map(v => {
    const s = v == null ? '' : String(v);
    return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }).join(',')).join('\r\n');
}

// ---------- date parsing for When I Work exports (Cayman local time) ----------
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
function parseDatePart(s) {
  let m;
  if ((m = s.match(/(\d{4})-(\d{1,2})-(\d{1,2})/))) return [+m[1], +m[2], +m[3]];
  if ((m = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/))) { let y = +m[3]; if (y < 100) y += 2000; return [y, +m[1], +m[2]]; } // US M/D/Y
  if ((m = s.match(/([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})/))) return [+m[3], MONTHS[m[1].toLowerCase()], +m[2]];
  if ((m = s.match(/(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?,?\s+(\d{4})/))) return [+m[3], MONTHS[m[2].toLowerCase()], +m[1]];
  return null;
}
function parseTimePart(s) {
  // strip a leading date so its digits are not read as a time
  const t = s.replace(/\d{4}-\d{1,2}-\d{1,2}T?/, ' ').replace(/\d{1,2}\/\d{1,2}\/\d{2,4}/, ' ');
  const m = t.match(/(\d{1,2})(?::(\d{2}))?(?::\d{2})?\s*([ap])\.?m?\.?/i) || t.match(/(\d{1,2}):(\d{2})/);
  if (!m) return null;
  let h = +m[1]; const min = +(m[2] || 0); const ap = m[3] && m[3].toLowerCase();
  if (ap === 'p' && h < 12) h += 12; if (ap === 'a' && h === 12) h = 0;
  return [h, min];
}
// returns UTC ms
function caymanMs(dateStr, timeStr) {
  const d = parseDatePart(dateStr || timeStr || ''); const t = parseTimePart(timeStr || '');
  if (!d || !t || !d[1]) return null;
  return Date.UTC(d[0], d[1] - 1, d[2], t[0], t[1]) + CAY_MS;
}

const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();

// Guess which CSV columns hold what.
function guessColumns(header) {
  const h = header.map(norm), find = (...res) => { for (const re of res) { const i = h.findIndex(x => re.test(x)); if (i >= 0) return i; } return -1; };
  return {
    tech: find(/^(employee|user|name|employee name|full name)$/, /employee/, /name/),
    first: find(/^first/), last: find(/^last/),
    date: find(/^(date|shift date|day)$/, /date/),
    start: find(/^(start|start time|clock in|in|time in|clock in time)$/, /start/, /clock in/, /\bin\b/),
    end: find(/^(end|end time|clock out|out|time out|clock out time)$/, /end/, /clock out/, /\bout\b/),
    job: find(/^(job|job site|site|location|position|task|project)$/, /job/, /site/, /location/, /position/)
  };
}

// Turn CSV rows into tech job blocks using a column mapping.
function wiwBlocks(rows, map) {
  const out = [], bad = [];
  rows.slice(1).forEach((r, i) => {
    const name = map.tech >= 0 ? r[map.tech] : [r[map.first], r[map.last]].filter(Boolean).join(' ');
    const dateStr = map.date >= 0 ? r[map.date] : '';
    let s = caymanMs(dateStr || r[map.start], r[map.start]);
    let e = caymanMs(dateStr || r[map.end] || r[map.start], r[map.end]);
    if (!name || s == null || e == null) { bad.push(i + 2); return; }
    if (e <= s) e += 24 * 3600 * 1000; // overnight
    out.push({ name, nameKey: norm(name), startMs: s, endMs: e, job: (map.job >= 0 && r[map.job]) || '(no job name)' });
  });
  return { blocks: out, badRows: bad };
}

// Split each sub shift across the jobs the tech logged at the same time.
// Break is taken off proportionally across the jobs (and unmatched time).
// Allocate the day's lunch once, using combined published durations per job.
function clockLunch(parts, schedules, minutes) {
  const plan = new Map();
  for(const s of schedules) {
    if(!s.published || !s.job_id) continue;
    const label=jobLabel(s.job,s.job_so);
    plan.set(label,(plan.get(label)||0)+(+new Date(s.ends_at)-new Date(s.starts_at)));
  }
  const longest=Math.max(...plan.values());
  let winners=[...plan.keys()].filter(j=>plan.get(j)===longest).sort();
  const ranked=[...parts].sort((a,b)=>b.hours-a.hours);
  let review=false, left=minutes/60;
  function consume(list,amount) {
    for(const row of list) {
      const take=Math.min(amount,row.hours);
      row.hours-=take; left-=take; amount-=take;
      if(amount<1e-9) break;
    }
  }
  for(const job of winners) consume(ranked.filter(x=>x.job===job),minutes/60/winners.length);
  if(left>1e-9) { review=true; consume(ranked,left); }
  if(review && ranked.length) ranked[0].flag=[ranked[0].flag,'Check lunch allocation'].filter(Boolean).join(' · ');
}

function matchJobs(shifts,blocks,techKeyById,schedules=[]) {
  const lines=[], days=new Map();
  for(const s of shifts){
    const flag=s.flags.filter(f=>f!=='Edited').join(' · ');
    if (s.inMs==null || s.outMs==null) {
      lines.push({shift:s,job:'— incomplete punch —',hours:null,flag}); continue;
    }
    const key=s.sub_id+'_'+s.day;
    if(!days.has(key)) days.set(key,{parts:[],minutes:0,s});
    const day=days.get(key);
    day.minutes+=s.breakMin||0;
    let cursor=s.inMs,first=true;
    function add(job,end,issue=''){
      if(end<=cursor)return;
      const item={shift:s,job,startMs:cursor,hours:(end-cursor)/36e5,flag:[first&&flag,issue].filter(Boolean).join(' · ')};
      lines.push(item); day.parts.push(item); cursor=end; first=false;
    }
    let mine=blocks.filter(b=>b.techKey===techKeyById(s.tech_id)&&b.endMs>s.inMs&&b.startMs<s.outMs).sort((a,b)=>a.startMs-b.startMs);
    // A held assignment overrides the lead's blocks only until the next switch or clock-out.
    for(const move of s.in?.moves||[]){
      const at=Math.max(s.inMs,Date.parse(move.at));
      if(at>=s.outMs)break;
      const before=mine.filter(b=>b.startMs<at).map(b=>({...b,endMs:Math.min(b.endMs,at)}));
      const after=move.job_id?[{startMs:at,endMs:s.outMs,job:jobLabel(move.job,move.job_so)}]:
        blocks.filter(b=>b.techKey===techKeyById(s.tech_id)&&b.endMs>at&&b.startMs<s.outMs).map(b=>({...b,startMs:Math.max(at,b.startMs)})).sort((a,b)=>a.startMs-b.startMs);
      mine=before.concat(after);
    }
    for(const b of mine){
      add('— outside tech jobs —',b.startMs,'Unallocated');
      add(b.job,Math.min(s.outMs,b.endMs));
    }
    add(mine.length?'— outside tech jobs —':'— no tech job found —',s.outMs,mine.length?'Unallocated':'Tech has no job time');
  }
  for(const {parts,minutes,s} of days.values()){
    const all=schedules.filter(t=>t.published&&caymanDay(t.starts_at)===s.day);
    const own=all.filter(t=>t.sub_ids?.includes(s.sub_id));
    clockLunch(parts,own.length?own:all.filter(t=>parts.some(x=>x.shift.tech_id===t.tech_id)),minutes);
  }
  return lines;
}
// Tech job entries (from the app) with hours and problem flags.
function techEntries(entries, nowMs = Date.now()) {
  return [...entries].sort((a, b) => new Date(a.start_at) - new Date(b.start_at) || a.id - b.id).map(e => {
    const startMs = new Date(e.start_at).getTime(), endMs = e.end_at ? new Date(e.end_at).getTime() : null;
    const flags = [];
    if (!endMs) flags.push(nowMs - startMs < 16 * 3600 * 1000 ? 'Still on job' : 'No end');
    const gross = ((endMs || nowMs) - startMs) / 3.6e6;
    if (gross > 14) flags.push('Over 14h');
    if (e.edited) flags.push('Edited');
    const net = endMs ? Math.max(0, gross - (e.break_min || 0) / 60) : null;
    return { ...e, startMs, endMs, day: caymanDay(startMs), breakMin: e.break_min || 0, gross, net, flags };
  });
}
// Blocks for matchJobs() from app tech time. techKey is the tech id as text.
function appBlocks(entries, nowMs = Date.now()) {
  return entries.map(e => ({ techKey: String(e.tech_id), startMs: new Date(e.start_at).getTime(),
    endMs: e.end_at ? new Date(e.end_at).getTime() : nowMs, job: e.job ? jobLabel(e.job, e.job_so) : '(no job name)' }));
}

// ---------- period presets (Cayman days, YYYY-MM-DD, inclusive) ----------
function periodRange(kind, todayYmd) {
  const d = new Date(todayYmd + 'T12:00:00Z'), y = d.getUTCFullYear(), m = d.getUTCMonth();
  const ymd = x => x.toISOString().slice(0, 10), add = (s, n) => { const t = new Date(s + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return ymd(t); };
  const mon = add(todayYmd, -((d.getUTCDay() + 6) % 7));
  switch (kind) {
    case 'today': return [todayYmd, todayYmd];
    case 'yesterday': return [add(todayYmd, -1), add(todayYmd, -1)];
    case 'week': return [mon, add(mon, 6)];
    case 'lastweek': return [add(mon, -7), add(mon, -1)];
    case 'month': return [ymd(new Date(Date.UTC(y, m, 1, 12))), ymd(new Date(Date.UTC(y, m + 1, 0, 12)))];
    case 'lastmonth': return [ymd(new Date(Date.UTC(y, m - 1, 1, 12))), ymd(new Date(Date.UTC(y, m, 0, 12)))];
    case 'year': return [`${y}-01-01`, `${y}-12-31`];
    case 'lastyear': return [`${y - 1}-01-01`, `${y - 1}-12-31`];
  }
  return null;
}

// ---------- hours report ----------
// opts: { from, to (YYYY-MM-DD), person: '' | 'techs' | 'subs' | 'tech:ID' | 'sub:ID', job: '' | job name label }
function hoursReport(data, opts, names) {
  const { from, to } = opts, person = opts.person || '', job = opts.job || '';
  const inDay = d => d >= from && d <= to;
  const tt = techEntries(data.tech_time).filter(e => inDay(e.day));
  const shifts = buildShifts(data.punches).filter(s => inDay(s.day));
  const subLines = matchJobs(shifts, appBlocks(data.tech_time), id => String(id), data.shifts);
  const wantTech = id => person === '' || person === 'techs' || person === 'tech:' + id;
  const wantSub = id => person === '' || person === 'subs' || person === 'sub:' + id;
  const lines = [];
  tt.forEach(e => { if (wantTech(e.tech_id)) lines.push({ day: e.day, role: 'Tech', pid: 'tech:' + e.tech_id, name: names.tech(e.tech_id), job: jobLabel(e.job, e.job_so), hours: e.net, flag: e.flags.filter(f => f !== 'Edited')[0] || '' }); });
  subLines.forEach(l => { if (wantSub(l.shift.sub_id)) lines.push({ day: l.shift.day, role: 'Sub', pid: 'sub:' + l.shift.sub_id, name: names.sub(l.shift.sub_id), job: l.job, hours: l.hours, flag: l.flag || '', tech: names.tech(l.shift.tech_id) }); });
  const rows = lines.filter(l => !job || l.job === job).sort((a, b) => a.day.localeCompare(b.day) || a.role.localeCompare(b.role) || a.name.localeCompare(b.name));
  const sum = (arr, f) => arr.reduce((a, x) => a + (f(x) || 0), 0);
  const group = (key) => { const m = new Map(); rows.forEach(r => { const k = key(r); if (!m.has(k)) m.set(k, []); m.get(k).push(r); }); return m; };
  const byPerson = [...group(r => r.pid)].map(([pid, rs]) => ({ pid, name: rs[0].name, role: rs[0].role, days: new Set(rs.map(r => r.day)).size, hours: sum(rs, r => r.hours), issues: rs.filter(r => r.flag).length }))
    .sort((a, b) => a.role.localeCompare(b.role) || a.name.localeCompare(b.name));
  const byJob = [...group(r => r.job)].map(([j, rs]) => ({ job: j, tech: sum(rs.filter(r => r.role === 'Tech'), r => r.hours), sub: sum(rs.filter(r => r.role === 'Sub'), r => r.hours) }))
    .map(r => ({ ...r, total: r.tech + r.sub })).sort((a, b) => (a.job.startsWith('—') - b.job.startsWith('—')) || b.total - a.total);
  const jobs = [...new Set(lines.map(l => l.job))].sort();
  return { rows, byPerson, byJob, jobs, tech: sum(rows.filter(r => r.role === 'Tech'), r => r.hours), sub: sum(rows.filter(r => r.role === 'Sub'), r => r.hours) };
}

// ---------- job costing: regular vs overtime hours per job ----------
// data: { tech_time, punches } covering whole weeks around [from, to]
// labour: { tech_reg, tech_ot, sub_reg, sub_ot, ot_week, ot_day } (ot rate 0 -> 1.5 x regular)
function mondayOf(ymd) { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7); return d.toISOString().slice(0, 10); }
function otRate(l, role) { const r = role === 'Tech' ? l.tech_reg : l.sub_reg, o = role === 'Tech' ? l.tech_ot : l.sub_ot; return +o || (+r || 0) * 1.5; }
function regRate(l, role) { return +(role === 'Tech' ? l.tech_reg : l.sub_reg) || 0; }
function jobCosting(data, opts, labour, names) {
  const { from, to } = opts, W = +labour.ot_week || 0, DAY = +labour.ot_day || 0;
  const segs = [], jobIdByLabel = new Map();
  techEntries(data.tech_time).forEach(e => {
    const job = jobLabel(e.job, e.job_so); if (e.job_id) jobIdByLabel.set(job, e.job_id);
    if (e.net != null && e.net > 0) segs.push({ pid: 'tech:' + e.tech_id, role: 'Tech', name: names.tech(e.tech_id), day: e.day, startMs: e.startMs, hours: e.net, job });
  });
  for(const punch of data.punches)for(const m of punch.moves||[])if(m.job_id)jobIdByLabel.set(jobLabel(m.job,m.job_so),m.job_id);
  matchJobs(buildShifts(data.punches), appBlocks(data.tech_time), id => String(id), data.shifts).forEach(l => {
    if (l.hours == null || l.hours <= 0) return;
    segs.push({ pid: 'sub:' + l.shift.sub_id, role: 'Sub', name: names.sub(l.shift.sub_id), day: l.shift.day, startMs: l.startMs ?? l.shift.inMs, hours: l.hours, job: l.job, tech: names.tech(l.shift.tech_id) });
  });
  // overtime: per person, in time order, hours past the weekly or daily limit
  const byP = new Map(); segs.forEach(x => { if (!byP.has(x.pid)) byP.set(x.pid, []); byP.get(x.pid).push(x); });
  for (const list of byP.values()) {
    list.sort((a, b) => a.startMs - b.startMs);
    const wk = new Map(), dy = new Map();
    for (const x of list) {
      const w = mondayOf(x.day), wc = wk.get(w) || 0, dc = dy.get(x.day) || 0;
      const otW = W > 0 ? Math.max(0, wc + x.hours - Math.max(wc, W)) : 0;
      const otD = DAY > 0 ? Math.max(0, dc + x.hours - Math.max(dc, DAY)) : 0;
      x.ot = Math.min(x.hours, Math.max(otW, otD)); x.reg = x.hours - x.ot;
      wk.set(w, wc + x.hours); dy.set(x.day, dc + x.hours);
    }
  }
  const inP = segs.filter(x => x.day >= from && x.day <= to);
  const jobs = new Map();
  for (const x of inP) {
    if (!jobs.has(x.job)) jobs.set(x.job, { job: x.job, job_id: jobIdByLabel.get(x.job) || null, unallocated: x.job.startsWith('—'), reg: 0, ot: 0, hours: 0, cost: 0, people: new Map(), days: new Map(), first: x.day, last: x.day, segs: [] });
    const j = jobs.get(x.job), c = x.reg * regRate(labour, x.role) + x.ot * otRate(labour, x.role);
    j.reg += x.reg; j.ot += x.ot; j.hours += x.hours; j.cost += c; j.segs.push(x);
    if (x.day < j.first) j.first = x.day; if (x.day > j.last) j.last = x.day;
    if (!j.people.has(x.pid)) j.people.set(x.pid, { pid: x.pid, name: x.name, role: x.role, reg: 0, ot: 0, hours: 0, cost: 0, days: new Set() });
    const p = j.people.get(x.pid); p.reg += x.reg; p.ot += x.ot; p.hours += x.hours; p.cost += c; p.days.add(x.day);
    if (!j.days.has(x.day)) j.days.set(x.day, { day: x.day, tech: 0, sub: 0, ot: 0, people: new Set() });
    const d = j.days.get(x.day); d[x.role === 'Tech' ? 'tech' : 'sub'] += x.hours; d.ot += x.ot; d.people.add(x.name);
  }
  return [...jobs.values()].sort((a, b) => (a.unallocated - b.unallocated) || b.hours - a.hours);
}
// Hours imported from When I Work (Productivity ledger), as segments per sales order.
// Live Apex Clock time is left out here: jobCosting already counts it.
function importedSegs(model) {
  const out = [];
  for (const j of model.jobs) {
    if (!/^SG-\d+$/.test(j.key)) continue;
    for (const r of j.rows) {
      if (r.source === 'live') continue;
      const reg = +r.reg || 0, ot = (+r.ot || 0) + (+r.double || 0);
      if (reg + ot <= 0) continue;
      out.push({ so: j.key, soName: j.name, pid: r.p, role: String(r.p).startsWith('sub:') ? 'Sub' : 'Tech', name: model.livePeople.get(r.p) || r.person,
        day: r.day, startMs: Date.parse(r.start) || Date.parse(r.day + 'T12:00:00Z'), reg, ot, hours: reg + ot, site: r.site, src: 'wiw' });
    }
  }
  return out;
}
// Add imported hours to jobCosting rows (same shape). opts.soOf(row) gives a row's sales order;
// opts.jobFor(so, name) gives { job_id, job } for a sales order with no live row yet.
function addImportedHours(list, segs, opts) {
  const { from, to, labour } = opts, bySo = new Map();
  for (const row of list) { const so = opts.soOf(row); if (so) bySo.set(so, row); row.wiw = row.wiw || 0; }
  for (const x of segs) {
    if (x.day < from || x.day > to) continue;
    let j = bySo.get(x.so);
    if (!j) {
      const t = opts.jobFor(x.so, x.soName);
      j = { job: t.job, job_id: t.job_id || null, so: x.so, unallocated: false, reg: 0, ot: 0, hours: 0, cost: 0, wiw: 0, people: new Map(), days: new Map(), first: x.day, last: x.day, segs: [] };
      bySo.set(x.so, j); list.push(j);
    }
    const c = x.reg * regRate(labour, x.role) + x.ot * otRate(labour, x.role);
    j.reg += x.reg; j.ot += x.ot; j.hours += x.hours; j.wiw += x.hours; j.cost += c; j.segs.push(x);
    if (x.day < j.first) j.first = x.day; if (x.day > j.last) j.last = x.day;
    if (!j.people.has(x.pid)) j.people.set(x.pid, { pid: x.pid, name: x.name, role: x.role, reg: 0, ot: 0, hours: 0, cost: 0, days: new Set() });
    const p = j.people.get(x.pid); p.reg += x.reg; p.ot += x.ot; p.hours += x.hours; p.cost += c; p.days.add(x.day);
    if (!j.days.has(x.day)) j.days.set(x.day, { day: x.day, tech: 0, sub: 0, ot: 0, people: new Set() });
    const d = j.days.get(x.day); d[x.role === 'Tech' ? 'tech' : 'sub'] += x.hours; d.ot += x.ot; d.people.add(x.name);
  }
  return list.sort((a, b) => (a.unallocated - b.unallocated) || b.hours - a.hours);
}
// Labour cost of a job with given rates (for the productivity calculator)
function jobLabourCost(j, rates) {
  let c = 0; for (const p of j.people.values()) c += p.reg * regRate(rates, p.role) + p.ot * otRate(rates, p.role); return c;
}

// ---------- cost sheet (.xlsx) reader: no library, reads the values Excel saved ----------
async function unzipXlsx(buf) {
  const u8 = new Uint8Array(buf), dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), files = {};
  let eocd = -1; for (let i = u8.length - 22; i >= Math.max(0, u8.length - 70000); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('not_xlsx');
  let p = dv.getUint32(eocd + 16, true); const n = dv.getUint16(eocd + 10, true), td = new TextDecoder();
  for (let k = 0; k < n; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
    const name = td.decode(u8.subarray(p + 46, p + 46 + nlen)); p += 46 + nlen + xlen + clen;
    if (!/\.(xml|rels)$/.test(name)) continue;
    const start = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true), raw = u8.subarray(start, start + csize);
    files[name] = method === 0 ? td.decode(raw) : await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
  }
  return files;
}
const xmlText = s => s.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
async function readXlsx(buf) {
  const f = await unzipXlsx(buf);
  const shared = (f['xl/sharedStrings.xml'] || '').match(/<si>[\s\S]*?<\/si>/g)?.map(x => (x.match(/<t[^>]*>[\s\S]*?<\/t>/g) || []).map(xmlText).join('')) || [];
  const rels = {}; for (const m of (f['xl/_rels/workbook.xml.rels'] || '').matchAll(/<Relationship\b[^>]*>/g)) { const id = /Id="([^"]+)"/.exec(m[0]), t = /Target="([^"]+)"/.exec(m[0]); if (id && t) rels[id[1]] = t[1].replace(/^\/?(xl\/)?/, 'xl/'); }
  const sheets = [];
  for (const m of (f['xl/workbook.xml'] || '').matchAll(/<sheet\b[^>]*>/g)) {
    const name = xmlText((/name="([^"]+)"/.exec(m[0]) || [])[1] || ''), rid = (/r:id="([^"]+)"/.exec(m[0]) || [])[1], xml = f[rels[rid]] || '', cells = {};
    for (const c of xml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = (/r="([A-Z]+\d+)"/.exec(c[1]) || [])[1], t = (/t="([^"]+)"/.exec(c[1]) || [])[1], body = c[2] || '';
      if (!ref) continue; const v = /<v>([\s\S]*?)<\/v>/.exec(body);
      if (t === 's') cells[ref] = v ? shared[+v[1]] : ''; else if (t === 'inlineStr') cells[ref] = xmlText(body); else if (t === 'str' || t === 'e') cells[ref] = v ? xmlText(v[1]) : ''; else if (v) cells[ref] = t === 'b' ? v[1] === '1' : Number(v[1]);
    }
    sheets.push({ name, cells });
  }
  return sheets;
}
// Apex cost sheet: one tab per product (Windows, Motorized Screens, Blinds, Shutters, Crimsafe...).
function parseCostSheet(sheets, fileName = '') {
  const num = v => typeof v === 'number' && isFinite(v) ? v : 0, low = s => String(s || '').trim().toLowerCase();
  const out = [];
  for (const sh of sheets) {
    const C = sh.cells, rows = {};
    for (const ref in C) { const m = /^A(\d+)$/.exec(ref); if (m && typeof C[ref] === 'string' && C[ref].trim()) rows[low(C[ref])] = +m[1]; }
    const find = (...names) => { for (const n of names) { const r = Object.keys(rows).find(k => k === n || k.startsWith(n)); if (r) return rows[r]; } return null; };
    const rTot = find('final material cost'), rLand = find('landed kyd', 'landed'), rMat = find('total materials'), rLab = Object.keys(rows).find(k => k === 'labour' || k === 'labor'), rBuck = find('bucking'), rInst = find('total install'), rProj = find('project total');
    if (!rTot || !rLand || !rProj) continue;
    const labRow = rLab ? rows[rLab] : null;
    const items = []; for (let r = 3; r < (rows['total'] || 14); r++) { const b = num(C['B' + r]) + num(C['C' + r]); if (b) items.push({ label: String(C['A' + r] || 'Item').trim(), amount: b }); }
    const extras = []; if (rInst) for (let r = rInst + 1; r < rProj; r++) if (C['A' + r] && num(C['B' + r])) extras.push({ label: String(C['A' + r]).trim(), amount: num(C['B' + r]) });
    const e = { name: sh.name, items, supplier: num(C['B' + rTot]), landed: num(C['B' + rLand]), markup: num(C['D' + (find('markup') || 0)]), mat_sell: num(C['B' + (rMat || 0)]),
      labour: labRow ? num(C['B' + labRow]) : 0, labour_hrs: labRow ? num(C['D' + labRow]) : 0, bucking: num(C['B' + (rBuck || 0)]), extras };
    e.extras_total = extras.reduce((a, x) => a + x.amount, 0);
    e.total = num(C['B' + rProj]) + e.extras_total;
    e.def = items.length === 1 && /^item 1$/i.test(items[0].label) && items[0].amount === 10000;
    e.inName = !!fileName && low(fileName).includes(low(sh.name).replace(/^motorized /, '').replace(/s$/, ''));
    out.push(e);
  }
  // pre-tick: the products named in the file name, otherwise every tab that is not the blank template
  const named = out.some(e => e.inName);
  out.forEach(e => { e.used = e.supplier > 0 && (named ? e.inName : !e.def); delete e.def; delete e.inName; });
  return out;
}
function estimateTotals(sheets) {
  const u = sheets.filter(s => s.used), sum = k => u.reduce((a, s) => a + (s[k] || 0), 0);
  const t = { supplier: sum('supplier'), landed: sum('landed'), mat_sell: sum('mat_sell'), labour: sum('labour'), labour_hrs: sum('labour_hrs'), bucking: sum('bucking'), extras: sum('extras_total'), total: sum('total') };
  t.rate = t.labour_hrs ? t.labour / t.labour_hrs : 45;
  return t;
}

// When I Work timesheet export (.xlsx, one tab per schedule) -> Productivity ledger rows.
// Same fields and key as tools/prepare_fy_productivity.py, so re-importing a day refreshes it.
function wiwTimesheetRows(sheets, companies = ['Apex Group', 'G-Tech', 'No Schedule']) {
  const col = ref => ref.replace(/\d+/g, ''), rowOf = ref => +ref.replace(/[A-Z]+/g, '');
  const p2 = n => String(n).padStart(2, '0');
  const stamp = v => { // Excel serial (Cayman wall time, no DST) or text -> 'YYYY-MM-DDTHH:MM:SS-05:00'
    if (typeof v === 'number' && isFinite(v) && v > 20000) { const d = new Date(Math.round((v - 25569) * 86400) * 1000);
      return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}T${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())}-05:00`; }
    const m = /^(\d{4})-(\d\d)-(\d\d)[ T](\d\d?):(\d\d)(?::(\d\d))?/.exec(String(v || '').trim()) || null;
    if (m) return `${m[1]}-${m[2]}-${m[3]}T${p2(m[4])}:${m[5]}:${m[6] || '00'}-05:00`;
    const u = /^(\d\d?)\/(\d\d?)\/(\d{4})(?:\s+(\d\d?):(\d\d)(?::(\d\d))?\s*([AP]M)?)?/i.exec(String(v || '').trim());
    if (!u) return null; let h = +(u[4] || 0); if (u[7]) h = h % 12 + (/p/i.test(u[7]) ? 12 : 0);
    return `${u[3]}-${p2(u[1])}-${p2(u[2])}T${p2(h)}:${u[5] || '00'}:${u[6] || '00'}-05:00`;
  };
  const clean = x => String(x ?? '').trim().split(/\s+/).filter(Boolean).join(' ');
  const num = x => +x || 0;
  const codes = (x, p) => [...new Set([...String(x || '').matchAll(new RegExp('(?<![A-Z0-9])' + p + '\\s*-\\s*(\\d+)(?!\\d)', 'gi'))].map(m => p + '-' + m[1]))].sort();
  const out = [], skipped = [];
  for (const s of sheets) {
    const grid = new Map(); for (const [ref, v] of Object.entries(s.cells)) { const r = rowOf(ref); if (!grid.has(r)) grid.set(r, {}); grid.get(r)[col(ref)] = v; }
    const rows = [...grid.keys()].sort((a, b) => a - b); if (!rows.length) continue;
    const head = grid.get(rows[0]), at = {}; for (const [c, v] of Object.entries(head)) at[clean(v)] = c;
    if (!at['Date'] || !at['First Name'] || !at['Start Time']) continue;
    if (!companies.includes(s.name)) { skipped.push(s.name); continue; }
    for (const r of rows.slice(1)) {
      const d = grid.get(r), g = k => d[at[k]];
      const dayStamp = stamp(g('Date')); if (!dayStamp) continue;
      const day = dayStamp.slice(0, 10), start = stamp(g('Start Time')), end = stamp(g('End Time')), site = clean(g('Job Site'));
      out.push({ person: clean(clean(g('First Name')) + ' ' + clean(g('Last Name'))), day, start, end,
        invalid: !start || !end || new Date(end) <= new Date(start), company: s.name, site,
        reg: num(g('Regular')), ot: num(g('OT')), double: num(g('Double OT')), break_min: num(g('Unpaid Breaks')), codes: codes(site, 'SG'), ap: codes(site, 'AP') });
    }
  }
  const seen = new Set(), rows = out.filter(v => { const k = [v.person, v.day, v.start, v.end, v.site, v.company].join('\u0001'); if (seen.has(k)) return false; seen.add(k); return true; });
  const by = new Map(); rows.forEach(v => { const k = v.person.toLowerCase() + '|' + v.day; if (!by.has(k)) by.set(k, []); by.get(k).push(v); });
  for (const g of by.values()) for (const v of g) v.conflict = v.invalid || g.some(o => o !== v && !o.invalid && v.start < o.end && o.start < v.end);
  return { rows, skipped };
}
// json.dumps([...]) exactly as Python writes it (", " separators, non-ASCII escaped), for the entry key
const pyJson = list => '[' + list.map(v => v == null ? 'null' : JSON.stringify(v).replace(/[\u0080-\uffff]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))).join(', ') + ']';
const wiwKeyText = v => pyJson([v.person, v.day, v.start, v.end, v.site, v.company]);

if (typeof module !== 'undefined') module.exports = { wiwTimesheetRows, wiwKeyText, importedSegs, addImportedHours, readXlsx, parseCostSheet, estimateTotals, mondayOf, jobCosting, jobLabourCost, buildShifts, techSummary, readCSV, toCSV, caymanMs, guessColumns, wiwBlocks, matchJobs, norm, techEntries, appBlocks, periodRange, hoursReport };
