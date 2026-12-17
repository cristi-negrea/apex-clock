// Generated from /report.js for the weekly email. Edit report.js, then copy again.
// deno-lint-ignore-file
const TZ = 'America/Cayman';
const caymanDay = d => new Date(d).toLocaleDateString('en-CA', { timeZone: TZ });
const jobLabel = (name, so) => name ? (so && !String(name).startsWith(so) ? `${name} (${so})` : name) : '?';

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
  const brk = pout ? pout.break_min : 0;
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

function toCSV(rows) {
  return rows.map(r => r.map(v => {
    const s = v == null ? '' : String(v);
    return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }).join(',')).join('\r\n');
}

// Split each sub shift across the jobs the tech logged at the same time.
// Break is taken off proportionally across the jobs (and unmatched time).
function matchJobs(shifts, blocks, techKeyById) {
  const lines = [];
  for (const s of shifts) {
    if (s.inMs == null || s.outMs == null) {
      lines.push({ shift: s, job: '— incomplete punch —', hours: null, flag: s.flags[0] });
      continue;
    }
    const key = techKeyById(s.tech_id);
    const mine = blocks.filter(b => b.techKey === key && b.endMs > s.inMs && b.startMs < s.outMs)
      .sort((a, b) => a.startMs - b.startMs);
    const grossMs = s.outMs - s.inMs, ratio = grossMs > 0 ? (s.net * 3.6e6) / grossMs : 0;
    // merge overlap per job, avoid double counting if tech blocks overlap each other
    let cursor = s.inMs; const perJob = new Map(); let matched = 0;
    for (const b of mine) {
      const a = Math.max(cursor, b.startMs, s.inMs), z = Math.min(b.endMs, s.outMs);
      if (z > a) { perJob.set(b.job, (perJob.get(b.job) || 0) + (z - a)); matched += z - a; cursor = z; }
    }
    if (!mine.length) {
      lines.push({ shift: s, job: '— no tech job found —', hours: s.net, flag: 'Tech has no job time' });
      continue;
    }
    for (const [job, ms] of perJob) lines.push({ shift: s, job, hours: ms * ratio / 3.6e6, flag: null });
    const un = grossMs - matched;
    if (un > 60000) lines.push({ shift: s, job: '— outside tech jobs —', hours: un * ratio / 3.6e6, flag: 'Unallocated' });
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
    const net = endMs ? Math.max(0, gross - (e.break_min || 0) / 60) : (flags[0] === 'Still on job' ? gross : null);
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
  const subLines = matchJobs(shifts, appBlocks(data.tech_time), id => String(id));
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

export { buildShifts, techEntries, appBlocks, matchJobs, hoursReport, periodRange, toCSV, caymanDay };
