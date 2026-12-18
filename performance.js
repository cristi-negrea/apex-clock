(()=>{
 const section=$('t-reports');
 section.insertAdjacentHTML('afterbegin',`<style>
 #perf table{width:100%}#perf td{vertical-align:top}#perf small{display:block;color:#546476}
 #perf .num{font-variant-numeric:tabular-nums}#perf .limit{color:#a73516;font-weight:bold}
 @media print{body.printJobs #t-reports>:not(#perf),body:not(.printJobs) #perf{display:none!important}
 #perf table,#perf small{font-size:9pt;white-space:normal}#perf tr{break-inside:avoid}#perf .scroll{overflow:visible!important}}
 </style><div class="bar noprint"><button class="btn pri" id="runJobs">Job profitability</button>
 <label>Published schedule through<input type="date" id="planEnd" min="${today()}" value="${addDays(today(),90)}"></label>
 <button class="btn" id="showSchedule">Scheduled reports</button></div>
 <div id="autoReports" class="card hidden noprint"></div>
 <div id="perf" class="card hidden"><h2>Job profitability</h2>
 <div class="bar noprint"><input id="jobFind" placeholder="Job or sales order"><select id="jobScope"><option value="">All jobs</option><option>Direct</option><option>Indirect</option><option>SO mismatch</option><option>Manual override</option><option>Forecast over budget</option><option>Projected loss</option><option>Missing stock cost</option><option>75%+</option><option>90%+</option><option>100%+</option></select>
 <select id="jobCrew"></select><button class="btn" id="jobExcel">Excel</button><button class="btn" id="jobCSV">CSV</button><button class="btn" id="jobPDF">Print / PDF</button><button class="btn" id="closeJobs">Close</button></div>
 <div id="performanceOut"></div></div>`);
 $('btn-report-csv').insertAdjacentHTML('afterend','<button class="btn" id="hoursExcel">Excel</button>');
 $('hoursExcel').onclick=()=>{
  if(!REPORT)return toast('Run a report first.');
  clockExcel('hours_'+REPORT.from+'_'+REPORT.to,[['Date','Name','Role','With tech','Job','Hours','Check'],...REPORT.r.rows.map(x=>[x.day,x.name,x.role,x.tech,x.job,x.hours,x.flag])]);
 };
 let jobs=[],rows=[],end;
 const cash=v=>v==null?'—':money(v), h=v=>v==null?'—':v.toFixed(2)+' h';
 function render(){
  const q=$('jobFind').value.trim().toLowerCase(),scope=$('jobScope').value,crew=$('jobCrew').value;
  function matches(j){
   if(crew&&!j.people.has(crew))return false;
   if(![j.title,j.rec?.zoho_name,j.rec?.zoho_number].join(' ').toLowerCase().includes(q))return false;
   switch(scope){
    case '':return true;
    case 'Indirect':return j.indirect;
    case 'Direct':return !j.indirect;
    case 'SO mismatch':return j.delta!=null&&j.delta!==0;
    case 'Manual override':return j.valueSource==='Manual'||j.materialSource==='Manual';
    case 'Forecast over budget':return j.forecastOver;
    case 'Projected loss':return j.finalProfit!=null&&valueCents(j.finalProfit)<0;
    case 'Missing stock cost':return j.materials==null;
    default:return j.use>=parseInt(scope);
   }
  }
  const list=jobs.filter(matches);
  const margin=v=>v==null?'':' · '+v.toFixed(1)+'%';
  const sum=k=>list.reduce((total,j)=>total+j[k],0);
  rows=performanceRows(list,crew);
  const pair=(a,b)=>`<td class="num">${h(a)}<small>${cash(b)}</small></td>`;
  $('performanceOut').innerHTML=`<p>${list.length} jobs · Closed time since Jan 2024 through ${today()} · Published through ${end} · Cayman</p>
  <p><b>Labour across ${list.length} jobs</b> · Actual ${h(sum('a'))} / ${cash(sum('ac'))} · Scheduled ${h(sum('s'))} / ${cash(sum('sc'))} · Forecast ${h(sum('projectedHours'))} / ${cash(sum('projected'))}</p>
  <div class="scroll" style="overflow:auto"><table><thead><tr><th>Job / crew</th><th>Estimate</th><th>Actual</th><th>Scheduled</th><th>Remaining</th><th>Used / progress</th><th>Final labour</th><th>Value / cost</th><th>Gross profit / projected</th></tr></thead><tbody>
  ${list.map(j=>`<tr><td><b>${esc(j.title)}</b> ${soFlag(j.rec,j.rec?.estimate?.sheets,true)}<small>${j.indirect?'Indirect · ':''}${j.materials==null?'Materials unknown':'Materials '+cash(j.materials)} · ${j.materialSource}${j.materialSource==='Manual'&&j.stock!=null?' (Zoho '+cash(j.stock)+')':''}${j.rec?.stock_at?' · stock '+caymanDay(j.rec.stock_at):''}</small></td>
  ${pair(j.e,j.ec)}${pair(j.a,j.ac)}${pair(j.s,j.sc)}${pair(j.remaining,j.left)}
  <td><span class="${j.level?'limit':''}">${j.level?'⚠ '+j.level+'% · ':''}${j.e||j.ec?j.use.toFixed(1)+'%':'—'}</span><small>${j.progress==null?'No progress set':j.progress+'% complete'}</small></td>
  <td class="num">${h(j.projectedHours)}<small>${cash(j.projected)}</small>${j.forecastOver?'<small class="limit">Over budget</small>':''}</td>
  <td>${cash(j.value)}<small>${j.valueSource}${j.valueSource==='Manual'&&j.order!=null?' (SO '+cash(j.order)+')':''}</small><small>Cost ${cash(j.cost)}</small></td>
  <td>${cash(j.profit)}${margin(j.margin)}<small class="${j.finalProfit<0?'limit':''}">${cash(j.finalProfit)}${margin(j.finalMargin)}</small></td></tr>
  ${[...j.people.values()].filter(p=>!crew||crew===p.pid).map(p=>`<tr><td>↳ ${esc(p.name)}<small>${cash(p.rate)}/h ${p.fallback?'fallback':''}</small></td>${pair(p.e,p.ec)}${pair(p.a,p.ac)}${pair(p.s,p.sc)}${pair(p.e==null?null:p.e-p.a,p.ec==null?null:p.ec-p.ac)}<td colspan="4"></td></tr>`).join('')}`).join('')}</tbody></table></div>
  <p class="muted">Crew filter keeps full job totals. Crew estimates follow scheduled shares, or actual shares without a schedule. Usage takes the higher of labour hours and cost. Forecast takes the higher of actual plus future shifts and actual divided by recorded progress. Without progress it covers booked work only. Profit assumes materials and other costs stay fixed.</p>
  <p class="muted">For training, travel or shop time, create a job named “Indirect – Training” or use the same prefix for another activity. Unallocated time is grouped with indirect work.</p>`;
 }
 $('runJobs').onclick=async()=>{
  const through=$('planEnd').value;
  if(!through||through<today())return toast('Choose today or a future date.');
  $('runJobs').disabled=true;
  try{
   const [data,lab]=await Promise.all([rpc('clock_admin_data',{p_code:CODE,p_from:'2024-01-01T00:00:00'+TZ_OFFSET,p_to:addDays(through,1)+'T00:00:00'+TZ_OFFSET}),loadLabour()]);
   jobs=clockBudgets(data,today(),through,lab);end=through;
   const names=new Map(jobs.flatMap(j=>[...j.people.values()].map(p=>[p.pid,p.name])));
   $('jobCrew').innerHTML='<option value="">All crew</option>'+[...names].map(([id,n])=>`<option value="${esc(id)}">${esc(n)}</option>`).join('');
   render();$('perf').classList.remove('hidden');
   document.dispatchEvent(new CustomEvent('clockBudgets',{detail:jobs}));
  }catch(e){toast(e.message)}finally{$('runJobs').disabled=false}
 };
 $('jobFind').oninput=$('jobScope').onchange=$('jobCrew').onchange=render;
 $('closeJobs').onclick=()=>$('perf').classList.add('hidden');
 $('jobExcel').onclick=()=>clockExcel('job_costs_'+today(),rows);
 $('jobCSV').onclick=()=>download('job_costs_'+today()+'.csv',rows.map(row=>row.map(v=>typeof v==='string'&&/^\s*[=+@-]/.test(v)?"'"+v:v)));
 $('jobPDF').onclick=()=>{document.body.classList.add('printJobs');window.print()};
 window.addEventListener('afterprint',()=>document.body.classList.remove('printJobs'));
 async function schedule(args={}){
  const box=$('autoReports');
  try{
   const cfg=await rpc('clock_report_schedule',{p_code:CODE,...args});
   box.innerHTML=`<h2>Scheduled hours</h2><p>Save a summary for the previous full period in Reports. Weekly periods start Monday. No emails. Friday delivery stays separate.</p>
   <div class="bar"><select id="cadence">${['off','daily','weekly','monthly'].map(x=>`<option ${x===cfg.cadence?'selected':''}>${x}</option>`).join('')}</select>
   <label>Cayman time<select id="runHour">${Array.from({length:24},(_,i)=>`<option value="${i}" ${cfg.run_hour===i?'selected':''}>${i}:00</option>`).join('')}</select></label><button class="btn pri" id="saveCadence">Save schedule</button></div>
   ${(cfg.runs||[]).map((r,i)=>`<p>${r.first_day} – ${r.last_day} · ${r.people} people · ${r.net_hours} h <button class="btn" data-summary="${i}">View current detail</button></p>`).join('')}`;
   box.classList.remove('hidden');
   $('saveCadence').onclick=()=>schedule({p_cadence:$('cadence').value,p_hour:+$('runHour').value});
   box.querySelectorAll('[data-summary]').forEach(b=>b.onclick=()=>{
    const r=cfg.runs[b.dataset.summary];$('r-period').value='custom';$('r-period').onchange();
    $('r-from').value=r.first_day;$('r-to').value=r.last_day;$('r-person').value=$('r-job').value='';$('btn-report').click();
   });
   if(args.p_cadence)toast('Schedule saved');
  }catch(e){toast(e.message)}
 }
 $('showSchedule').onclick=()=>$('autoReports').classList.contains('hidden')?schedule():$('autoReports').classList.add('hidden');
})();
