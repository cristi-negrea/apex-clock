// Shared staff and office totals. Dates are Cayman shift-start dates.
function attendanceWeek(data,kind,id,from) {
  return attendancePeriod(data,kind,id,from,addDays(from,6));
}
function attendancePeriod(data,kind,id,from,to) {
  const tech=kind==='tech';
  const count=1+(Date.parse(to)-Date.parse(from))/86400000;
  const blocks=tech ? techEntries(data.entries||data.tech_time).filter(e=>e.tech_id===id).map(e=>({
    ...e,label:jobLabel(e.job,e.job_so),start:e.startMs,end:e.endMs
  })) : buildShifts(data.punches).filter(s=>s.sub_id===id).map(s=>({
    ...s,label:'With '+(data.tech_names?.[s.tech_id]||data.techs?.find(t=>t.id===s.tech_id)?.name||'?'),start:s.inMs,end:s.outMs
  }));
  const events=(data.events||[]).filter(e=>e.role===kind&&e.person===id&&e.workday>=from&&e.workday<=to);
  const days=Array.from({length:count},(_,i)=>{
    const date=addDays(from,i);
    const shifts=data.shifts.filter(s=>s.published&&caymanDay(s.starts_at)===date&&(tech?s.tech_id===id:s.sub_ids.includes(id)));
    const entries=blocks.filter(b=>b.day===date);
    const scheduledMs=shifts.reduce((n,s)=>n+Math.max(0,new Date(s.ends_at)-new Date(s.starts_at)),0);
    const scheduled=scheduledMs/36e5-(scheduledMs>5*36e5?1:0);
    const worked=entries.reduce((n,b)=>n+(b.net||0),0);
    const minutes=entries.reduce((n,b)=>n+b.breakMin,0);
    const problems=new Set(entries.flatMap(b=>b.flags.filter(f=>f!=='Edited')));
    const edits=events.filter(e=>e.workday===date);
    const policy=edits.find(e=>e.action==='policy');
    if(policy?.result?.review) problems.add('Check lunch allocation');
    const request=edits.find(e=>e.action==='request'&&!e.resolved);
    if(request) problems.add('Correction requested');
    if(shifts.length && !entries.length && Date.now()>+new Date(shifts[0].starts_at)+600000) problems.add('Missing clock-in');
    if(entries.length && shifts.length) {
      if(entries[0].start>+new Date(shifts[0].starts_at)+600000) problems.add('Late start');
      if(entries.at(-1).end && entries.at(-1).end<+new Date(shifts.at(-1).ends_at)-600000 && Date.now()>+new Date(shifts.at(-1).ends_at)) problems.add('Early finish');
    }
    if(!tech && data.tech_time) {
      const lines=matchJobs(entries,appBlocks(data.tech_time),String,data.shifts);
      lines.filter(l=>l.flag).forEach(l=>problems.add(l.flag));
      for(const e of entries)e.jobs=lines.filter(l=>l.shift===e&&l.hours!=null);
    }
    return {date,entries,scheduled,worked,shifts,minutes,problems:[...problems],request,edits,waived:policy?.detail==='waive'};
  });
  const sum=field=>days.reduce((s,d)=>s+d[field],0);
  return {days,events,scheduled:sum('scheduled'),worked:sum('worked'),issues:days.filter(d=>d.problems.length).length,
   approved:events[0]?.action==='approve',version:events[0]?.id||0,
   incomplete:days.some(d=>d.request||d.entries.some(e=>!e.end||!e.start))};
}
function clockDuration(hours){return fmtDur(hours*36e5)}
function clockDelta(h){return (h<0?'−':h>0?'+':'')+clockDuration(Math.abs(h))}

// Allocate schedule minutes once per person/day, even when all visits are <= 5h.
function planLunch(shifts){
 const groups=new Map();
 for(const s of shifts){
   s.lunchByPerson={};
   const people=[...(s.tech_id?['tech:'+s.tech_id]:[]),...s.sub_ids.map(id=>'sub:'+id)];
   if(!people.length)people.push('open:'+s.id);
   for(const person of people){
     const key=person+'/'+caymanDay(s.starts_at);
     if(!groups.has(key))groups.set(key,[]);
     groups.get(key).push({s,person,job:String(s.job_id||0),hours:(new Date(s.ends_at)-new Date(s.starts_at))/36e5});
   }
 }
 for(const parts of groups.values()){
   const total=parts.reduce((v,p)=>v+p.hours,0);
   if(total>5)clockLunch(parts,parts.map(p=>({...p.s,published:true,job:p.job,job_id:p.job,job_so:null})),60);
   for(const p of parts)p.s.lunchByPerson[p.person]=Math.round(((new Date(p.s.ends_at)-new Date(p.s.starts_at))/36e5-p.hours)*60);
 }
 for(const s of shifts){
   const mins=Object.values(s.lunchByPerson);
   s.break_min=mins[0];s.crewLunch=mins.reduce((a,b)=>a+b,0)/mins.length;
 }
}
