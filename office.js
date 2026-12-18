// Weekly attendance review. Keep the detailed punch ledgers available as drill-downs.
let sheetStart=mondayOf(today()), selectedSheet='', showPlan=true, officeBusy=false;
const sheetStamp=d=>fmtDate(d+'T17:00:00Z');
function sheetPeople(start){
 return ['tech','sub'].flatMap(kind=>D[kind+'s'].map(p=>({
   kind,id:p.id,name:p.name,active:p.active,key:kind+':'+p.id,...attendanceWeek(D,kind,p.id,start)
 }))).filter(p=>p.active||p.worked||p.scheduled||p.issues||p.events.length).sort((a,b)=>a.name.localeCompare(b.name));
}
function renderAttention(){
 const pending=(D.events||[]).filter(e=>e.action==='request'&&!e.resolved);
 const items=pending.map(e=>({key:e.role+':'+e.person,date:e.workday,label:e.detail}));
 const week=sheetPeople(mondayOf(today()));
 for(const p of week)for(const d of p.days){
   const issue=d.problems.filter(f=>!['Still on job','Still clocked in','Correction requested','Missing clock-in'].includes(f));
   if(issue.length)items.push({key:p.key,date:d.date,label:issue.join(' · ')});
 }
 $('attendance-alerts').innerHTML=items.length?`<div class="card"><h2>Requires attention (${items.length})</h2>${items.map(i=>`<div class="reviewline"><b>${esc(whoName(i.key))}</b><span>${sheetStamp(i.date)} · ${esc(i.label)}</span><button class="btn sm" data-review="${i.key}" data-day="${i.date}">Review</button></div>`).join('')}</div>`:'';
}
function sheetHistory(p){
 function brief(a){
   if(!a)return '—';
   const at=a.start_at||a.at;
   return [sheetStamp(caymanDay(at)),a.kind,fmtTime(at),a.end_at?fmtTime(a.end_at):'',a.job_id?jobName(a.job_id):'',techName(a.tech_id),a.break_min+'m lunch',a.note].filter(Boolean).join(' · ');
 }
 return `<details class="card"><summary>Correction and review history</summary>${p.events.filter(e=>!['punch','change','policy'].includes(e.action)).map(e=>`<p><b>${fmtDate(e.stamp)} ${fmtTime(e.stamp)} · ${e.action==='request'?'Employee':'Office'} · ${esc(e.action)}</b> ${esc(e.detail||'')}${e.action==='edit'?`<br>${esc(brief(e.prior))} → ${esc(brief(e.result))}`:''}</p>`).join('')||'<p>No corrections this week.</p>'}</details>`;
}
function renderOffice(){
 renderAttention();
 if(CUR_TAB!=='sheets')return;
 const all=sheetPeople(sheetStart),filter=$('sheet-filter').value,q=$('sheet-search').value.trim().toLowerCase();
 const list=all.filter(p=>(!filter||filter===p.kind||(filter==='issues'&&p.issues)||(filter==='approved'&&p.approved))&&p.name.toLowerCase().includes(q));
 const p=all.find(p=>p.key===selectedSheet);
 $('sheet-period').textContent=sheetStamp(sheetStart)+' – '+sheetStamp(addDays(sheetStart,6));
 $('sheet-filters').classList.toggle('hidden',!!p);
 const target=$('sheet-body');
 if(!p){
   target.innerHTML=`<div class="card"><table><thead><tr><th>Employee (${list.length})</th><th>Role</th><th>Scheduled</th><th>Worked</th><th>Difference</th><th>Days to check</th><th>Status</th></tr></thead><tbody>${list.map(x=>`<tr data-openperson="${x.key}"><td><button class="personlink" data-openperson="${x.key}">${esc(x.name)}</button></td><td>${x.kind==='tech'?'Technician':'Subcontractor'}</td><td>${clockDuration(x.scheduled)}</td><td><b>${clockDuration(x.worked)}</b></td><td>${clockDelta(x.worked-x.scheduled)}</td><td>${x.issues||'—'}</td><td>${x.approved?'<span class="st in">Approved</span>':x.issues?'<span class="st other">Review</span>':'Pending'}</td></tr>`).join('')}</tbody></table>${list.length?'':'<p>No matching employees.</p>'}</div>`;
   return;
 }
 const next=list[(list.findIndex(x=>x.key===p.key)+1)%list.length]||all[0];
 const tech=p.kind==='tech';
 const cell=(e,end)=>{
   const at=end?e.end:e.start,record=tech?e:end?e.out:e.in;
   return record?`<button class="personlink" data-${tech?'ttedit':'edit'}="${record.id}">${at?fmtTime(at):'Open'}</button>`:'Missing';
 };
 target.innerHTML=`<div class="card">
   <div class="reviewline"><button class="btn sm" data-backlist>‹ Employees</button><b>${esc(p.name)} · ${tech?'Technician':'Subcontractor'}</b><button class="btn sm" data-openperson="${next.key}">Next employee ›</button></div>
   <div class="reviewline"><label><input type="checkbox" id="show-plan" ${showPlan?'checked':''}> Show scheduled shifts</label><span>${clockDuration(p.worked)} worked · ${clockDuration(p.scheduled)} scheduled · ${clockDelta(p.worked-p.scheduled)}</span>
   <button class="btn pri" data-decision="approve" data-version="${p.version}" ${p.approved||p.incomplete||!p.worked?'disabled':''}>${p.approved?'Approved':'Approve attendance'}</button></div>
   ${p.incomplete?'<p>Resolve requests and complete open entries before approval.</p>':''}
   <table><thead><tr><th>Date</th><th>In</th><th>Out</th><th>Lunch</th><th>Worked</th><th>Scheduled</th><th>Difference</th><th>Job or crew</th></tr></thead><tbody>${p.days.map(d=>`
   <tr class="sheetday"><td>${sheetStamp(d.date)}</td><td colspan="2"><button class="btn sm" data-newentry="${d.date}">+ ${tech?'Time':'Punch'}</button></td><td>${d.minutes}m</td><td>${clockDuration(d.worked)}</td><td>${clockDuration(d.scheduled)}</td><td>${clockDelta(d.worked-d.scheduled)}</td><td>${d.minutes||d.waived?`<button class="btn sm" data-decision="${d.waived?'auto':'waive'}" data-day="${d.date}">${d.waived?'Restore lunch':'Review lunch'}</button>`:''}</td></tr>
   ${showPlan?d.shifts.map(s=>`<tr class="muted"><td>Scheduled</td><td>${fmtTime(s.starts_at)}</td><td>${fmtTime(s.ends_at)}</td><td colspan="5">${esc(s.job||'')}</td></tr>`).join(''):''}
   ${d.entries.map(e=>`<tr><td>${e.flags.includes('Edited')?'Edited':'Recorded'}</td><td>${cell(e,false)}</td><td>${cell(e,true)}</td><td>${e.breakMin}m</td><td>${e.net==null?'—':clockDuration(e.net)}</td><td colspan="3" class="wrap">${esc(e.label)} ${esc(e.note||'')}${(e.jobs||[]).map(j=>'<br>'+esc(j.job)+' · '+clockDuration(j.hours)).join('')}</td></tr>`).join('')}
   ${d.problems.length?`<tr><td colspan="8" class="wrap issue">${esc(d.problems.join(' · '))} ${d.request?`${esc(d.request.detail)} <button class="btn sm" data-decision="resolve" data-day="${d.date}">Resolve request</button>`:''}</td></tr>`:''}`).join('')}</tbody></table></div>${sheetHistory(p)}`;
}
async function changeWeek(d){
 sheetStart=mondayOf(d);
 $('sheet-body').textContent='Loading attendance…';
 await refresh();
}
$('sheet-filter').onchange=renderOffice;
$('sheet-search').oninput=renderOffice;
document.addEventListener('change',e=>{if(e.target.id==='show-plan'){showPlan=e.target.checked;renderOffice()}});
document.addEventListener('click',async e=>{
 const b=e.target.closest('[data-review],[data-openperson],[data-backlist],[data-weekmove],[data-newentry],[data-decision],[data-ledger]');
 if(!b||officeBusy)return;
 const a=b.dataset;
 if(a.ledger)return goTab(a.ledger);
 if(a.review){selectedSheet=a.review;sheetStart=mondayOf(a.day);goTab('sheets');return}
 if(a.weekmove)return changeWeek(+a.weekmove?addDays(sheetStart,7*Number(a.weekmove)):today());
 if(a.openperson||a.backlist!==undefined){selectedSheet=a.openperson||'';renderOffice();return}
 const [k,id]=selectedSheet.split(':');
 if(a.newentry){
   if(k==='tech'){openTT(null);$('dt-tech').value=id;$('dt-date').value=a.newentry}
   else openPunch(null,{day:a.newentry,sub_id:Number(id)});
 }
 if(a.decision){
   const reason=a.decision==='approve'?'Attendance reviewed':prompt(a.decision==='resolve'?'How was this request resolved?':a.decision==='waive'?'Remove the daily deduction. Enter the reason.':'Restore automatic lunch. Enter the reason.');
   if(!reason?.trim())return;
   officeBusy=true;b.disabled=true;
   try{await rpc('clock_review',{p_code:CODE,p_kind:k,p_person:+id,p_day:a.day||sheetStart,p_action:a.decision,p_reason:reason,p_version:Number(a.version||0)});ALLJ=null;toast('Attendance updated')}
   catch(err){toast(err.message)}
   finally{officeBusy=false;await refresh()}
 }
});
