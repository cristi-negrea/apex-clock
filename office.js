// Weekly attendance review. Keep the detailed punch ledgers available as drill-downs.
let sheetStart=mondayOf(today()), selectedSheet='', showPlan=false, officeBusy=false;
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
 return `<details class="card"><summary>Correction and review history</summary>${p.events.filter(e=>!['punch','change','policy'].includes(e.action)).map(e=>`<p><b>${fmtDate(e.stamp)} ${fmtTime(e.stamp)} · ${e.action==='request'?'Employee':'Office'} · ${esc(e.action)}</b> ${esc(e.detail||'')}${e.action==='edit'?`<br>${esc(brief(e.prior))} → ${esc(brief(e.result))}`:''}</p>`).join('')||'<p>No corrections this period.</p>'}</details>`;
}
function renderOffice(){
 renderAttention();
 if(CUR_TAB!=='sheets')return;
 const month=monthly(),end=sheetEnd(),q=$('sheet-search').value.trim().toLowerCase(),filter=$('sheet-filter').value;
 const all=month?['tech','sub'].flatMap(kind=>D[kind+'s'].map(x=>({...x,kind,key:kind+':'+x.id,...attendancePeriod(D,kind,x.id,sheetStart,end),approved:false}))).filter(x=>x.active||x.worked||x.scheduled||x.events.length).sort((a,b)=>a.name.localeCompare(b.name)):sheetPeople(sheetStart);
 const list=all.filter(x=>(!filter||filter===x.kind||(filter==='issues'&&x.issues)||(filter==='approved'&&x.approved))&&x.name.toLowerCase().includes(q));
 const p=list.find(x=>x.key===selectedSheet)||list[0];
 $('sheet-period').textContent=sheetStamp(sheetStart)+' – '+sheetStamp(end);
 $('period-choice').value=month?sheetStart.slice(0,7):'week';
 $('sheet-filter').querySelector('[value=approved]').disabled=month;
 const target=$('sheet-body');
 $('sheet-rail').innerHTML='<table><tbody>'+list.map(x=>`<tr data-openperson="${x.key}" class="${x===p?'chosen':''}"><td><button class="personlink" data-openperson="${x.key}">${esc(x.name)}</button></td><td>${x.issues?'<span class="st other" title="Days to review">⚠ '+x.issues+'</span>':x.approved?'✓':''}</td></tr>`).join('')+'</tbody></table>';
 if(!p){target.innerHTML='<p>No matching employees.</p>';return}
 selectedSheet=p.key;
 const tech=p.kind==='tech',h=x=>x==null?'—':x.toFixed(2);
 const cell=(e,end)=>{
  const at=end?e.end:e.start,record=tech?e:end?e.out:e.in;
  return record?`<button class="personlink" data-${tech?'ttedit':'edit'}="${record.id}">${at?fmtTime(at):'Open'}</button>`:'Missing';
 };
 const diff=x=>'<span style="color:'+(x>0?'#b43024':'inherit')+'">'+(x>0?'+':'')+h(x)+'</span>';
 const totals=p=>'<td>'+h(p.worked)+'</td><td>'+h(p.scheduled)+'</td><td>'+diff(p.worked-p.scheduled)+'</td>';
 const days=p.days.map(d=>{
  const entries=d.entries.length?d.entries:[null];
  const plan=showPlan?d.shifts.map(s=>'<div class="muted">Scheduled '+fmtTime(s.starts_at)+' – '+fmtTime(s.ends_at)+' · '+esc(s.job||'')+'</div>').join(''):'';
  const flags=d.problems.length?'<div class="issue">'+esc(d.problems.join(' · '))+(d.request?' '+esc(d.request.detail)+' <button class="btn sm" data-decision="resolve" data-day="'+d.date+'">Resolve request</button>':'')+'</div>':'';
  return entries.map((e,i)=>`<tr>${i?'':'<td rowspan="'+entries.length+'">'+sheetStamp(d.date)+' <button class="personlink" aria-label="Add entry '+d.date+'" data-newentry="'+d.date+'">+</button></td>'}
  <td>${e?cell(e,false):''}</td><td>${e?cell(e,true):''}</td><td>${e?h(e.net):''}</td>
  <td class="wrap">${e?(e.breakMin?'<span class="clock-tag">'+e.breakMin+' min</span> ':'')+'<span class="clock-tag">'+esc(e.label)+'</span> '+esc(e.note||'')+(e.flags.includes('Edited')?' · Edited':'')+(e.jobs||[]).map(j=>'<br>'+esc(j.job)+' · '+h(j.hours)).join(''):''}
  ${i?'':plan+flags+(d.minutes||d.waived?'<button class="personlink" data-decision="'+(d.waived?'auto':'waive')+'" data-day="'+d.date+'">'+(d.waived?'Restore lunch':'Review lunch')+'</button>':'')}</td>
  ${i?'':totals(d).replaceAll('<td>','<td rowspan="'+entries.length+'">')}</tr>`).join('');
 }).join('');
 const ot=LAB?jobCosting(D,{from:sheetStart,to:end},LAB,{tech:techName,sub:subName}).reduce((sum,j)=>sum+(j.people.get(p.key)?.ot||0),0):null;
 target.innerHTML=`<div class="reviewline"><button class="btn sm" data-backlist>Employees</button><b style="font-size:19px">${esc(p.name)}</b>
 <label><input type="checkbox" id="show-plan" ${showPlan?'checked':''}> Show shifts</label>
 <button class="btn sm" id="sheet-export">Export</button><button class="btn sm" onclick="window.print()">Print</button>
 ${month?'<button class="btn" id="weekly-return">Weekly approval</button>':'<button class="btn pri" data-decision="approve" data-version="'+p.version+'" '+(p.approved||p.incomplete||!p.worked?'disabled':'')+'>'+(p.approved?'Approved':'Approve attendance')+'</button>'}</div>
 <p>${ot==null?'':'Regular '+h(p.worked-ot)+' · Overtime '+h(ot)+' · '}<b>Worked ${h(p.worked)}</b> · Scheduled ${h(p.scheduled)} · Difference ${diff(p.worked-p.scheduled)}</p>
 ${p.incomplete?'<p>Resolve requests and complete open entries before approval.</p>':''}
 <div class="sheet-scroll"><table><thead><tr><th>Day</th><th>In</th><th>Out</th><th>Total</th><th>Details</th><th>Worked</th><th>Scheduled</th><th>Difference</th></tr></thead>
 <tbody>${days}</tbody><tfoot><tr><td colspan="5">Total</td>${totals(p)}</tr></tfoot></table></div>${sheetHistory(p)}`;
 if(month)$('weekly-return').onclick=()=>changeWeek(sheetStart);
 $('sheet-export').onclick=()=>download('attendance-'+sheetStart+'.csv',[['Employee','Day','In','Out','Hours','Break min','Job','Worked','Scheduled','Difference'],...p.days.flatMap(d=>(d.entries.length?d.entries:[null]).map((e,i)=>[p.name,d.date,e?.start?fmtTime(e.start):'',e?.end?fmtTime(e.end):'',e?h(e.net):'',e?.breakMin??'',e?.label||'',...(!i?[h(d.worked),h(d.scheduled),h(d.worked-d.scheduled)]:['','',''])].map(x=>typeof x==='string'&&/^[=+@-]/.test(x)?"'"+x:x)))]);
}
let monthMode=false;
const monthly=()=>monthMode;
function sheetEnd(){return monthly()?addDays(addDays(sheetStart,32).slice(0,7)+'-01',-1):addDays(sheetStart,6)}
const periods=$('period-choice');
for(let i=0;i<18;i++){
 const t=new Date(today()+'T12:00:00Z');t.setUTCDate(1);t.setUTCMonth(t.getUTCMonth()-i);
 periods.add(new Option(t.toLocaleDateString('en-US',{timeZone:'UTC',month:'long',year:'numeric'}),t.toISOString().slice(0,7)));
}
periods.onchange=async()=>{
 if(periods.value==='week')return changeWeek(today());
 monthMode=true;sheetStart=periods.value+'-01';$('sheet-filter').value='';$('sheet-body').textContent='Loading…';await refresh();
};
async function changeWeek(d){
 monthMode=false;sheetStart=mondayOf(d);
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
 if(a.review){monthMode=false;$('sheet-search').value='';$('sheet-filter').value='';selectedSheet=a.review;sheetStart=mondayOf(a.day);goTab('sheets');return}
 if(a.weekmove&&monthMode&&+a.weekmove){
   const n=periods.selectedIndex-Number(a.weekmove);if(n>0&&n<periods.options.length){periods.selectedIndex=n;periods.onchange()}return;
 }
 if(a.weekmove)return changeWeek(+a.weekmove?addDays(sheetStart,7*Number(a.weekmove)):today());
 if(a.backlist!==undefined){$('sheet-search').focus();return}
 if(a.openperson){selectedSheet=a.openperson||'';renderOffice();return}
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
