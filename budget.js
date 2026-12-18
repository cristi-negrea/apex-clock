// Whole-job budgets. Build the schedule chronologically before applying any UI filters.
function clockBudgets(data,day,horizon,lab,now=Date.now()){
 const staff=new Map(),jobs=new Map(),labels=new Map();
 for(const kind of ['tech','sub'])for(const p of data[kind+'s'])staff.set(kind+':'+p.id,p);
 const name=pid=>staff.get(pid)?.name||pid;
 function create(key,rec,title){
  const row={rec,title,people:new Map(),a:0,ac:0,s:0,sc:0,future:0,fc:0};
  jobs.set(key,row);return row;
 }
 for(const rec of data.jobs){
  const label=jobLabel(rec.name,rec.zoho_number);
  create(rec.id,rec,label);
  labels.set(label,labels.has(label)?null:rec.id);
 }
 function member(j,pid){
  if(!j.people.has(pid)){
   const raw=staff.get(pid)?.rate, fallback=raw==null||raw==='';
   j.people.set(pid,{pid,name:name(pid),rate:fallback?jobRate(j.rec):+raw,fallback,a:0,ac:0,s:0,sc:0,future:0,fc:0});
  }
  return j.people.get(pid);
 }
 const actual=jobCosting(data,{from:'2024-01-01',to:day},lab,{tech:id=>name('tech:'+id),sub:id=>name('sub:'+id)});
 for(const a of actual){
  const j=jobs.get(a.job_id||labels.get(a.job))||create('other:'+a.job,null,a.job);
  for(const x of a.people.values()){
   const p=member(j,x.pid);
   p.a+=x.hours;p.ac+=(x.reg+1.5*x.ot)*p.rate;
  }
 }
 const shifts=data.shifts.filter(s=>s.published&&caymanDay(s.starts_at)<=horizon).map(s=>({...s,sub_ids:s.sub_ids||[]})).sort((a,b)=>Date.parse(a.starts_at)-Date.parse(b.starts_at));
 planLunch(shifts);
 const counts=new Map();
 function over(key,h,limit){
  const prev=counts.get(key)||0;counts.set(key,prev+h);
  return limit>0?Math.min(h,Math.max(0,prev+h-limit)):0;
 }
 for(const s of shifts){
  const date=caymanDay(s.starts_at);
  for(const [pid,minutes] of Object.entries(s.lunchByPerson)){
   if(pid.startsWith('open:'))continue;
   const h=Math.max(0,(Date.parse(s.ends_at)-Date.parse(s.starts_at))/36e5-minutes/60);
   const ot=Math.max(over(pid+'/w/'+mondayOf(date),h,+lab.ot_week),over(pid+'/d/'+date,h,+lab.ot_day));
   const j=jobs.get(s.job_id)||jobs.get('unknown')||create('unknown',null,'Unassigned job');
   const p=member(j,pid),cost=(h+ot*.5)*p.rate;
   p.s+=h;p.sc+=cost;
   if(Date.parse(s.starts_at)>now){p.future+=h;p.fc+=cost}
  }
 }
 for(const j of jobs.values()){
  for(const p of j.people.values())for(const k of ['a','ac','s','sc','future','fc'])j[k]+=p[k];
  const r=j.rec,c=r?.calc||{},e=r?.estimate?.sheets?.some(s=>s.used)?estOf(r):null;
  j.indirect=!r||/^Indirect\s*[-–·:]/i.test(r.name);
  j.e=e?.labour_hrs??null;j.ec=e?.labour??null;
  j.progress=c.pct!=null&&c.pct!==''?Math.max(0,Math.min(100,+c.pct)):null;
  j.left=j.ec==null?null:j.ec-j.ac;
  j.remaining=j.e==null?null:j.e-j.a;
  j.use=Math.max(j.ec>0?j.ac/j.ec:0,j.e>0?j.a/j.e:0)*100;
  j.level=[100,90,75].find(n=>j.use>=n)||0;
  j.projected=Math.max(j.ac+j.fc,j.progress>0?j.ac*100/j.progress:0);
  j.projectedHours=Math.max(j.a+j.future,j.progress>0?j.a*100/j.progress:0);
  j.value=jobValue(r);j.materials=matActual(r);
  j.cost=j.materials==null?null:j.ac+j.materials+(e?.bucking||0)+(+c.other||0);
  j.profit=j.value==null||j.cost==null?null:j.value-j.cost;
  j.finalProfit=j.profit==null?null:j.profit+j.ac-j.projected;
  // Compare source amounts before any manual overrides. Keep zero distinct from unknown.
  const amount=v=>v==null||String(v).trim()===''||!Number.isFinite(+v)?null:valueCents(+v)/100;
  j.order=amount(r?.zoho_total);
  j.sheet=e&&r.estimate.sheets.every(x=>!x.used||Number.isFinite(x.total))?amount(e.total):null;
  j.stock=amount(r?.stock_value);
  j.delta=j.order==null||j.sheet==null?null:(valueCents(j.order)-valueCents(j.sheet))/100;
  j.valueSource=amount(c.value)!=null?'Manual':j.order!=null?'Zoho SO':j.sheet!=null?'Cost sheet':'Unknown';
  j.materialSource=amount(c.materials)!=null?'Manual':j.stock!=null?'Zoho stock':'Unknown';
  j.margin=j.value>0&&j.profit!=null?100*j.profit/j.value:null;
  j.finalMargin=j.value>0&&j.finalProfit!=null?100*j.finalProfit/j.value:null;
  j.forecastOver=(j.ec>0&&valueCents(j.projected)>valueCents(j.ec))||(j.e>0&&j.projectedHours>j.e+1e-8);
  for(const p of j.people.values()){
   const share=j.s?p.s/j.s:j.a?p.a/j.a:null;
   p.e=j.e==null||share==null?null:j.e*share;
   p.ec=j.ec==null||share==null?null:j.ec*share;
  }
 }
 return [...jobs.values()].filter(j=>j.people.size||j.e!=null||j.rec?.active).sort((a,b)=>b.use-a.use||b.ac-a.ac||a.title.localeCompare(b.title));
}
function performanceRows(jobs,crew){
 const cols=['Job','Crew member','Type','Estimate h','Estimate $','Actual h','Actual $','Scheduled h','Scheduled $','Left h','Left $','Used %','Progress %','Forecast h','Forecast labour $','Job value $','Materials $','Cost so far $','Gross profit $','Projected profit $','SO difference $','Stock checked','Rate source','Zoho SO $','Cost sheet $','Zoho stock $','Value source','Materials source','Margin %','Projected margin %','Forecast over labour budget'];
 const rows=[cols];
 for(const j of jobs){
  const start=[j.title,'Job total',j.indirect?'Indirect':'Direct'];
  rows.push([...start,j.e,j.ec,j.a,j.ac,j.s,j.sc,j.remaining,j.left,j.ec||j.e?j.use:null,j.progress,j.projectedHours,j.projected,j.value,j.materials,j.cost,j.profit,j.finalProfit,j.delta,j.rec?.stock_at||'','',j.order,j.sheet,j.stock,j.valueSource,j.materialSource,j.margin,j.finalMargin,j.ec||j.e?(j.forecastOver?'Yes':'No'):'']);
  for(const p of j.people.values())if(!crew||crew===p.pid)rows.push([j.title,p.name,p.pid,p.e,p.ec,p.a,p.ac,p.s,p.sc,p.e==null?null:p.e-p.a,p.ec==null?null:p.ec-p.ac,...Array(11).fill(''),p.fallback?'Fallback':'Staff',...Array(cols.length-23).fill('')]);
 }
 return rows.map(row=>row.map(v=>Number.isFinite(v)?+v.toFixed(2):v??''));
}
