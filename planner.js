let planState={items:[],assigned:[]};
const calendarDates=()=>{
 const days=[$('ds-date').value,...[...document.querySelectorAll('#ds-repeat input:checked')||[]].map(i=>i.value)];
 if(editingShift)return days.slice(0,1);
 return [...new Set(Array.from({length:Math.min(12,Math.max(1,+$('series').value||1))},(_,i)=>days.map(d=>addDays(d,7*i))).flat())].sort();
};
async function savePlan(rows){
 const p_rows=[rows].flat().map(({p_code,...row})=>row);
 return rpc('clock_plan_save',{p_code:CODE,p_rows});
}
const planUsers=s=>[...(s.tech_id?['tech:'+s.tech_id]:[]),...(s.sub_ids||[]).map(id=>'sub:'+id)];
function planConflicts(shifts,items){
 const problems=new Map(),add=(s,msg)=>problems.set(s.id,[...(problems.get(s.id)||[]),msg]);
 const timelines=new Map();
 for(const s of shifts){
  for(const key of planUsers(s)){
   if(!timelines.has(key))timelines.set(key,[]);
   timelines.get(key).push(s);
  }
 }
 for(const [key,list] of timelines){
  list.sort((a,b)=>Date.parse(a.starts_at)-Date.parse(b.starts_at));
  const away=items.filter(x=>x.role+':'+x.person===key&&x.status==='approved'&&x.category!=='available');
  for(const [i,s] of list.entries()){
   for(let j=i+1;j<list.length&&Date.parse(list[j].starts_at)<Date.parse(s.ends_at);j++){
    add(s,'Double booking');add(list[j],'Double booking');
   }
   if(away.some(x=>Date.parse(x.starts)<Date.parse(s.ends_at)&&Date.parse(x.ends)>Date.parse(s.starts_at)))add(s,'Approved absence');
  }
 }
 return problems;
}
async function fetchPlan(days,extra={}){
 return rpc('clock_office_plan',{p_code:CODE,p_from:days[0]+'T00:00:00'+TZ_OFFSET,p_to:addDays(days.at(-1),1)+'T00:00:00'+TZ_OFFSET,...extra});
}
function planPanel(){
 const items=planState.items||[],assigned=new Set(planState.assigned||[]);
 const jobs=D.jobs.filter(j=>j.active&&!(+j.calc?.pct>=100)&&!assigned.has(j.id));
 const pending=items.filter(x=>x.status==='pending').length;
 const issues=planConflicts(SCHED.edges||SCHED.shifts,items);
 const waiting=SCHED.shifts.filter(s=>s.published&&Date.parse(s.ends_at)>Date.now()&&s.confirmed<planUsers(s).length);
 const visible=SCHED.shifts.filter(s=>issues.has(s.id));
 const button=(s,label)=>`<button class="btn sm" data-shiftedit="${s.id}">${esc(s.tech||'Open')} · ${fmtDate(s.starts_at)} ${fmtTime(s.starts_at)} · ${label}</button>`;
 const prior=[...$('planning').querySelectorAll('details')].map(x=>x.open);
 $('planning').innerHTML=`<div class="bar">
 <details ${prior[0]?'open':''}><summary>Requests (${pending})</summary>${items.map(x=>`<p>${esc((x.role==='tech'?techName:subName)(x.person))} · ${esc(x.category)} · ${fmtDate(x.starts)} ${fmtTime(x.starts)} – ${fmtDate(x.ends)} ${fmtTime(x.ends)} · ${esc(x.note)}
 ${(x.status==='pending'?['approved','declined']:['cancelled']).map(status=>`<button class="btn sm" data-decideplan="${x.id}" data-status="${status}">${{approved:'Approve',declined:'Decline',cancelled:'Cancel approval'}[status]}</button>`).join('')}</p>`).join('')||'No requests'}</details>
 <details ${prior[1]?'open':''}><summary>Needs scheduling (${jobs.length})</summary>${jobs.map(j=>`<button class="btn sm" data-planjob="${j.id}">+ ${esc(j.name)}</button>`).join('')||'All assigned'}</details>
 <details ${prior[2]?'open':''}><summary>Awaiting confirmation (${waiting.length})</summary>${waiting.map(s=>button(s,s.confirmed+'/'+planUsers(s).length)).join('')}</details>
 <details ${visible.length?'open':''}><summary>Conflicts (${visible.length})</summary>${visible.map(s=>button(s,issues.get(s.id)[0])).join('')}</details>
 </div>`;
 $('btn-publish').disabled||=visible.some(s=>!s.published);
 $('sched-grid').querySelectorAll('[data-shiftedit]').forEach(x=>{if(issues.has(+x.dataset.shiftedit)){x.style.outline='2px solid #b43625';x.title=issues.get(+x.dataset.shiftedit)[0]+' · '+x.title}});
}
$('planning').onclick=async e=>{
 const d=e.target.dataset;
 if(d.planjob)openShift(null,{job:+d.planjob,day:SCHED.days.find(x=>x>=today())||SCHED.days[0]});
 if(d.decideplan){
  try{await fetchPlan(SCHED.days,{p_id:+d.decideplan,p_status:d.status});await loadSched()}
  catch(err){toast(err.message)}
 }
};
$('series').onchange=renderBudget;
