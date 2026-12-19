// FY 2026/27: private historical records and existing live costing segments. No writes to clock punches.
const FYProductivity=(()=>{
 const start='2026-04-01', end='2027-03-31';
 const norm=s=>String(s??'').trim().replace(/\s+/g,' ').toLowerCase();
 const refs=(s,p='SG')=>[...new Set([...String(s??'').matchAll(new RegExp('(?:^|[^A-Z0-9])'+p+'\\s*-\\s*(\\d+)','gi'))].map(m=>p+'-'+m[1]))];
 const hours=r=>+r.reg + +r.ot + +(r.double||0);
 const inFY=d=>d>=start&&d<=end;
 function model(packet,live,labour,asOf=end){
  const src=packet.source||{}, orders=src.orders||{}, invoices=src.invoices||{}, mats=src.materials||{}, hist=src.hours||{}, projects=src.projects||{};
  const map=new Map((packet.mappings||[]).map(m=>[m.kind+'|'+m.source_key,m.target]));
  const jobs=new Map(), people=new Map(), livePeople=new Map(), liveJobs=new Map(), allocations=[], held=[], materialReview=[], invoiceReview=[];
  const get=(kind,k)=>map.get(kind+'|'+k);
  for(const [role,arr] of [['tech',live.techs||[]],['sub',live.subs||[]]])for(const p of arr)livePeople.set(role+':'+p.id,p.name);
  for(const j of live.jobs||[])liveJobs.set('job:'+j.id,j);
  const name=p=>livePeople.get(p)||p.replace(/^wiw:/,'');
  function personKey(r){const n=norm(r.person),chosen=get('person',n);if(chosen==='historical')return 'wiw:'+n;if(chosen&&livePeople.has(chosen))return chosen;const matches=[...livePeople].filter(([_,v])=>norm(v)===n);return matches.length===1?matches[0][0]:'wiw:'+n}
  function person(k,n){if(!people.has(k))people.set(k,{key:k,name:n||name(k),reg:0,ot:0,double:0,historical:0,live:0,unallocated:0,missing:0,cost:0});return people.get(k)}
  function job(k){if(!jobs.has(k)){const o=orders[k],j=liveJobs.get(k)||[...liveJobs.values()].find(x=>x.zoho_number===k);jobs.set(k,{key:k,name:o?.name||j?.name||k,order:o||null,liveJob:j||null,value:o&& !['void','draft'].includes(o.status)?+o.value:null,revenue:null,material:null,matIssues:0,reg:0,ot:0,double:0,historical:0,live:0,cost:0,missing:0,people:new Map(),rows:[]})}return jobs.get(k)}
  const valid=k=>!orders[k]||!['draft','void'].includes(orders[k].status);
  for(const [k,o] of Object.entries(orders))if(valid(k))job(k);
  // Match AP projects only when evidence identifies one sales order. Multiple orders require review.
  function resolve(label,explicit,aps,jid){
   if(explicit?.length===1)return valid(explicit[0])?explicit[0]:'unallocated';
   if(explicit?.length>1)return 'unallocated';
   const candidates=new Set((aps||[]).flatMap(a=>[...(projects[a]||[]),...[...liveJobs.values()].filter(j=>refs(j.name,'AP').includes(a)).map(j=>j.zoho_number).filter(Boolean)]).filter(valid));
   if(candidates.size===1)return [...candidates][0];
   if(candidates.size>1)return 'unallocated';
   if(jid){const j=liveJobs.get('job:'+jid);if(j?.zoho_number&&valid(j.zoho_number))return j.zoho_number;if(j)return 'job:'+j.id}
   const exact=[...liveJobs].filter(([_,j])=>norm(j.name)===norm(label));
   if(exact.length===1){const [k,j]=exact[0];return j.zoho_number&&valid(j.zoho_number)?j.zoho_number:k}
   if(/^(admin|warehouse|workshop|training|meeting|maintenance)(\s|$)/i.test(label))return 'indirect';
   return 'unallocated';
  }
  function allocation(k,r){const m=get('entry',k)||get('site',norm(r.site));return m&&valid(m)?m:resolve(r.site,r.codes,r.ap)}
  for(const [id,v] of Object.entries(invoices)){
   if(v.codes.length===1&&valid(v.codes[0])){const j=job(v.codes[0]);j.revenue=(j.revenue??0)+Number(v.value)}
   else if(+v.value!==0)invoiceReview.push(v);
  }
  for(const [id,v] of Object.entries(mats)){
   if(v.status==='matched'&&v.codes.length===1&&valid(v.codes[0])){const j=job(v.codes[0]);j.material=(j.material??0)+Number(v.cost)}
   else{
    materialReview.push(v);
    // Flag any order in the FY cohort if cost cannot be reconciled.
    for(const k of v.codes||[])if(jobs.has(k))job(k).matIssues++;
   }
  }
  // Every tagged zero invoice item needs a verified cost. No duplicate total or implicit zero.
  const pendingMat=new Set();
  for(const v of Object.values(invoices))for(const l of v.lines||[])if(l.price===0&&l.product&&l.codes?.length===1&&valid(l.codes[0])&&mats[l.product]?.status!=='matched'){
   const k=l.codes[0]+'|'+l.product;if(!pendingMat.has(k)){pendingMat.add(k);job(l.codes[0]).matIssues++}
  }
  const rate=(p,day)=>(packet.rates||[]).filter(r=>r.person===p&&r.effective<=day).sort((a,b)=>b.effective.localeCompare(a.effective))[0];
  // Live clock presence wins for the whole person/day, even if a punch is unfinished.
  // That deliberately holds imported partial-day records rather than counting the same time twice.
  const occupied=new Set();
  const occupy=(p,a,b)=>{if(!a)return;let d=caymanDay(a),last=b?caymanDay(b):d;if(d<start)d=start;if(last>asOf)last=asOf;while(d<=last){occupied.add(p+'|'+d);const x=new Date(d+'T12:00:00Z');x.setUTCDate(x.getUTCDate()+1);d=x.toISOString().slice(0,10)}};
  for(const r of [...(live.tech_time||[]),...(live.open_tech_time||[])])occupy('tech:'+r.tech_id,r.start_at,r.end_at);
  for(const r of live.punches||[])occupy('sub:'+r.sub_id,r.at,r.at);
  for(const s of buildShifts(live.punches||[]))if(s.inMs&&s.outMs)occupy('sub:'+s.sub_id,s.inMs,s.outMs);
  function add(r,k,p,source){
   const h=hours(r),rateRec=rate(p,r.day),c=rateRec?h?+r.reg*+rateRec.rate + +r.ot*+rateRec.rate*+rateRec.ot + +(r.double||0)*+rateRec.rate*+rateRec.double_ot:0:0;
   const pr=person(p,r.person); const j=job(k);const missing=rateRec?0:h;
   for(const q of [pr,j]){q.reg+=+r.reg;q.ot+=+r.ot;q.double+=+(r.double||0);q[source]+=h;q.cost+=c;q.missing+=missing}
   if(k==='unallocated'||k==='indirect')pr.unallocated+=h;
   j.people.set(p,(j.people.get(p)||0)+h);j.rows.push({...r,p,source,key:k,rate:rateRec?.rate??null});
  }
  const byIdentityDay=new Map();
  for(const [id,r] of Object.entries(hist)){const key=personKey(r)+'|'+r.day; if(!byIdentityDay.has(key))byIdentityDay.set(key,[]);byIdentityDay.get(key).push([id,r])}
  for(const [id,r] of Object.entries(hist)){
   if(!inFY(r.day)||r.day>asOf)continue;
   const p=personKey(r),k=allocation(id,r);
   const aliasConflict=r.start&&r.end&&byIdentityDay.get(p+'|'+r.day).some(([other,x])=>other!==id&&x.start&&x.end&&r.start<x.end&&x.start<r.end&&x.company===r.company);
   const blocked=(r.conflict||aliasConflict)?'Invalid or overlapping source entry':(r.company==='G-Tech'||(r.company==='No Schedule'&&!(get('entry',id)&&k!=='unallocated')))?'Separate company / no schedule':occupied.has(p+'|'+r.day)?'Live clock exists on this day':(!get('person',norm(r.person))&&[...livePeople].filter(([_,n])=>norm(n)===norm(r.person)).length>1)?'Ambiguous employee identity':'';
   const row={...r,id,p,key:k,blocked};allocations.push(row);person(p,r.person);
   if(blocked){held.push(row);continue}
   add(r,k,p,'historical');
  }
  for(const j of jobCosting(live,{from:start,to:asOf},labour,{tech:id=>name('tech:'+id),sub:id=>name('sub:'+id)})){
   const mapped=get('site',norm(j.job));const k=mapped&&valid(mapped)?mapped:resolve(j.job,refs(j.job),refs(j.job,'AP'),j.job_id);
   for(const s of j.segs)add({day:s.day,person:s.name,reg:s.reg,ot:s.ot,double:0,site:j.job},k,s.pid,'live');
  }
  return {jobs:[...jobs.values()],people:[...people.values()],allocations,held,materialReview,invoiceReview,livePeople,liveJobs,rate,source:src};
 }
 return {model,norm,hours,start,end,refs};
})();
if(typeof module!=='undefined')module.exports=FYProductivity;
if(typeof document!=='undefined')(()=>{
 let packet,live,labour,model,pending,mode='jobs',page=0;
 const root=$('t-productivity'), body=$('fy-content'), status=$('fy-status');
 const fmt=n=>n==null?'—':Number(n).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
 const cash=n=>n==null?'—':'$'+fmt(n);
 const h=FYProductivity.hours, norm=FYProductivity.norm, e=esc;
 const table=(cols,rows)=>'<div style="overflow:auto"><table><thead><tr>'+cols.map(c=>'<th>'+e(c)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.map(c=>'<td>'+c+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
 const btn=(kind,key,label)=>'<button type="button" class="btn sm" data-fy-action="'+kind+'" data-fy-key="'+e(key)+'">'+e(label)+'</button>';
 const todayFY=()=>today()<FYProductivity.end?today():FYProductivity.end;
 async function load(force=false){
  if(pending)return pending;
  if(packet&&!force){draw();rates();return}
  status.textContent='Loading FY records and live hours…';
  pending=(async()=>{
   const code=CODE;
   [packet,live,labour]=await Promise.all([rpc('clock_fy_productivity',{p_code:code}),rpc('clock_admin_data',{p_code:code,p_from:mondayOf(FYProductivity.start)+'T00:00:00'+TZ_OFFSET,p_to:addDays(todayFY(),1)+'T00:00:00'+TZ_OFFSET}),loadLabour()]);
   if(code!==CODE)throw Error('Session changed.');
   model=FYProductivity.model(packet,live,labour,todayFY());
   status.textContent='FY 2026/27 · 1 April 2026 – '+todayFY()+' · KYD · recorded hours and costs';
   draw();rates();
  })();
  try{await pending}catch(err){packet=null;status.textContent=err.message;$('fy-rate-list').textContent=err.message}finally{pending=null}
 }
 function recompute(){model=FYProductivity.model(packet,live,labour,todayFY());draw();rates()}
 function pickRows(arr){const q=norm($('fy-search').value);const filtered=arr.filter(x=>!q||norm(x.search).includes(q));const max=Math.max(0,Math.ceil(filtered.length/80)-1);page=Math.min(page,max);$('fy-page-label').textContent=(filtered.length?80*page+1:0)+'–'+Math.min(80*(page+1),filtered.length)+' of '+filtered.length;$('fy-prev').disabled=page===0;$('fy-next').disabled=page===max;return filtered.slice(page*80,page*80+80).map(x=>x.cells)}
 function label(k){const j=model.jobs.find(x=>x.key===k);return j?k+' · '+j.name:k}
 function draw(){
  if(!model)return;
  const jobs=model.jobs, people=model.people, alloc=model.allocations;
  const total=people.reduce((a,p)=>a+h(p),0),historical=people.reduce((a,p)=>a+p.historical,0),liveHours=people.reduce((a,p)=>a+p.live,0);
  const separate=model.held.filter(r=>r.company==='G-Tech').reduce((a,r)=>a+h(r),0);
  const unallocated=jobs.filter(j=>j.key==='unallocated').reduce((a,j)=>a+h(j),0);
  $('fy-kpis').innerHTML=[['Recorded hours',fmt(total)],['When I Work',fmt(historical)],['Apex Clock',fmt(liveHours)],['Unallocated hours',fmt(unallocated)],['Held hours',fmt(model.held.reduce((a,r)=>a+h(r),0))],['G-Tech (held)',fmt(separate)]].map(([l,v])=>'<div class="kpi"><div class="v">'+v+'</div><div class="l">'+l+'</div></div>').join('');
  $('fy-modes').querySelectorAll('button').forEach(b=>b.classList.toggle('on',b.dataset.fyMode===mode));
  let cols,rows;
  const rateGap=x=>x.missing>0?(x.missing>=h(x)-1e-6?'—':cash(x.cost))+' <span class="flag">Rate required · '+fmt(x.missing)+'h</span>':h(x)>0?cash(x.cost):'—';
  function profit(j){
   if(j.revenue==null||j.material==null||j.matIssues||j.missing>0||!h(j))return 'Incomplete';
   return cash(j.revenue-j.material-j.cost)+(j.revenue>0?' ('+((j.revenue-j.material-j.cost)/j.revenue*100).toFixed(1)+'%)':'');
  }
  if(mode==='jobs'){
   cols=['Job / sales order','Status','SO value','Invoiced','Matched materials','Historical h','Live h','Total h','Known labour cost','Recorded margin*'];
   rows=jobs.sort((a,b)=>(b.order?.day||'').localeCompare(a.order?.day||'')||h(b)-h(a)).map(j=>({search:j.key+' '+j.name+' '+(j.order?.ref||'')+' '+(j.order?.status||''),cells:[btn('detail',j.key,j.key)+'<div>'+e(j.name)+'</div>',e(j.key==='unallocated'||j.key==='indirect'?'Non-job hours':j.order?.status||'Order not in export'),cash(j.value),cash(j.revenue),cash(j.material)+(j.matIssues?' <span class="flag">Review '+j.matIssues+'</span>':j.material==null?' <span class="flag">Missing</span>':''),fmt(j.historical),fmt(j.live),fmt(h(j)),rateGap(j),profit(j)]}));
  }else if(mode==='people'){
   cols=['Employee','Regular h','OT h','Double OT h','Historical h','Live h','Total h','Indirect / unallocated h','Labour cost'];
   rows=people.sort((a,b)=>a.name.localeCompare(b.name)).map(p=>({search:p.name,cells:[e(p.name),fmt(p.reg),fmt(p.ot),fmt(p.double),fmt(p.historical),fmt(p.live),fmt(h(p)),fmt(p.unallocated),rateGap(p)]}));
  }else if(mode==='allocation'||mode==='held'){
   cols=['Employee','Date / local time','Site','Company','Break min','Reg / OT / double','Hours','Allocation / reason','Review'];
   rows=(mode==='held'?model.held:alloc).filter(r=>mode==='held'||!r.blocked).sort((a,b)=>a.site.localeCompare(b.site)||b.day.localeCompare(a.day)).map(r=>({search:[r.person,r.site,r.day,r.key,r.company,r.blocked].join(' '),cells:[e(r.person),e(r.day)+'<br>'+e(r.start?.slice(11,19)||'—')+'–'+e(r.end?.slice(11,19)||'—'),e(r.site||'(blank)'),e(r.company),fmt(r.break_min),[r.reg,r.ot,r.double].map(fmt).join(' / '),fmt(h(r)),e(r.blocked||label(r.key)),btn('entry',r.id,'Entry')+' '+(r.site?btn('site',r.site,'All site'): '')+' '+btn('person',r.person,'Person')]}));
  }else if(mode==='material'){
   cols=['SKU / item','Sales orders','Reported qty','FY invoice qty','Reported cost','Issue'];
   rows=model.materialReview.map(r=>({search:[r.name,r.sku,r.codes.join(' ')].join(' '),cells:[e(r.sku||'')+'<div>'+e(r.name)+'</div>',e(r.codes.join(', ')),fmt(r.qty),fmt(r.invoice_qty),cash(r.cost),e(r.status)]}));
  }else{
   cols=['Invoice','Date','Customer','Value','Issue'];rows=model.invoiceReview.map(v=>({search:v.number+' '+v.name,cells:[e(v.number),e(v.day),e(v.name),cash(v.value),e(v.codes.length?'Multiple / excluded orders':'Missing SO reference')]}));
  }
  body.innerHTML=table(cols,pickRows(rows));
  $('fy-note').textContent=mode==='jobs'?'* Recorded margin = FY invoiced revenue − matched landed materials − costed hours. Other costs, credits, prior-year work and unallocated time may still change the result. Missing inputs stay incomplete.':mode==='held'?'Held records are retained but excluded from combined hours. G-Tech stays separate. Assign a No Schedule entry explicitly to include it in Apex hours. Live punches take precedence for the entire matched person/day.':mode==='allocation'?'Site mapping applies to all matching historical and live site labels. Use Entry to override one historical record. Recorded breaks and overtime are retained.':mode==='material'?'Only single-SG zero-value products with matching FY invoice quantities and references contribute matched costs. Unverified rows are held for review.':mode==='people'?'Totals exclude held records. Hourly rates are effective-dated in Settings → FY productivity rates.':'Nonzero invoices without one valid sales order are not included in job revenue.';
 }
 function options(arr,chosen){return arr.map(([v,l])=>'<option value="'+e(v)+'" '+(chosen===v?'selected':'')+'>'+e(l)+'</option>').join('')}
 function rates(){
  if(!model)return;
  const select=$('fy-rate-person'),v=select.value;
  const pp=new Map(model.people.map(p=>[p.key,p.name]));for(const [k,n] of model.livePeople)pp.set(k,n);
  select.innerHTML=options([...pp].sort((a,b)=>a[1].localeCompare(b[1])),v);
  $('fy-rate-list').innerHTML=table(['Employee','Effective date','KYD/h','OT ×','Double OT ×'],(packet.rates||[]).map(r=>[e(pp.get(r.person)||r.person),e(r.effective),fmt(r.rate),fmt(r.ot),fmt(r.double_ot)]));
 }
 async function save(kind,key,value){
  await rpc('clock_fy_productivity_edit',{p_code:CODE,p_kind:kind,p_key:key,p_value:value});
  packet=await rpc('clock_fy_productivity',{p_code:CODE});recompute();toast('Saved');
 }
 function edit(kind,key){
  const modal=$('fy-dialog'), title=$('fy-dialog-title'), select=$('fy-map-value');
  const target=(packet.mappings||[]).find(m=>m.kind===kind&&m.source_key===(kind==='entry'?key:norm(key)))?.target||'';
  title.textContent=kind==='person'?'Link employee · '+key:kind==='entry'?'Allocate historical entry':'Map all site entries · '+key;
  const opts=kind==='person'?[['','Auto by exact name'],['historical','Historical only'],...[...model.livePeople].map(([k,n])=>[k,n])]:[['','Auto match'],['unallocated','Unallocated'],['indirect','Indirect activity'],...model.jobs.filter(j=>j.key!=='unallocated'&&j.key!=='indirect'&&/^SG-/.test(j.key)).map(j=>[j.key,label(j.key)]),...[...model.liveJobs].filter(([_,j])=>!['void','draft'].includes(model.source.orders?.[j.zoho_number]?.status)).map(([k,j])=>[j.zoho_number||k,(j.zoho_number||k)+' · '+j.name])];
  select.innerHTML=options([...new Map(opts)],target);
  $('fy-map-save').onclick=async()=>{const b=$('fy-map-save');b.disabled=true;try{await save(kind,kind==='entry'?key:norm(key),{target:select.value});modal.close()}catch(err){toast(err.message,5000)}finally{b.disabled=false}};
  modal.showModal();
 }
 function details(k){
  const j=model.jobs.find(x=>x.key===k);if(!j)return;
  $('fy-detail-title').textContent=label(k);
  $('fy-detail-body').innerHTML=table(['Employee','Hours'],[...j.people].map(([p,v])=>[e(model.people.find(x=>x.key===p)?.name||p),fmt(v)]))+table(['Date','Person','Source','Site','Regular','OT','Double OT','Rate'],j.rows.map(r=>[e(r.day),e(r.person),e(r.source),e(r.site)+(r.source==='live'?' '+btn('site',r.site,'Map site'):'') ,fmt(r.reg),fmt(r.ot),fmt(r.double),cash(r.rate)]));
  $('fy-detail').showModal();
 }
 $('fy-detail').addEventListener('click',ev=>{const b=ev.target.closest('[data-fy-action]');if(b){ev.preventDefault();$('fy-detail').close();edit(b.dataset.fyAction,b.dataset.fyKey)}});
 root.addEventListener('click',ev=>{
  const b=ev.target.closest('button');if(!b)return;
  if(b.dataset.fyMode){mode=b.dataset.fyMode;page=0;draw()}
  if(b.dataset.fyAction){if(b.dataset.fyAction==='detail')details(b.dataset.fyKey);else edit(b.dataset.fyAction,b.dataset.fyKey)}
 });
 $('fy-refresh').onclick=()=>load(true);
 $('fy-search').oninput=()=>{page=0;draw()};
 $('fy-prev').onclick=()=>{page=Math.max(0,page-1);draw()};
 $('fy-next').onclick=()=>{page++;draw()};
 $('fy-export').onclick=()=>{if(!model)return;const rows=[['Job','Customer','Order status','SO KYD','Invoiced KYD','Matched material KYD','Material issues','Historic hours','Live hours','Regular','OT','Double OT','Missing rate hours','Known labour KYD']];for(const j of model.jobs)rows.push([j.key,j.name,j.order?.status||'',j.value,j.revenue,j.material,j.matIssues,j.historical,j.live,j.reg,j.ot,j.double,j.missing,j.cost]);download('apex-fy-2026-27.csv',rows.map(r=>r.map(v=>typeof v==='string'&&/^[=+@-]/.test(v)?"'"+v:v)))};
 $('fy-rate-save').onclick=async()=>{
  const b=$('fy-rate-save'),p=$('fy-rate-person').value,d=$('fy-rate-date').value,r=$('fy-rate-value').value,o=$('fy-rate-ot').value,t=$('fy-rate-double').value;
  if(!p||!d||r===''||o===''||t===''||+r<0||+o<1||+t<1){toast('Enter a person, effective date and valid rates');return}
  b.disabled=true;try{await save('rate',p,{effective:d,rate:+r,ot:+o,double_ot:+t})}catch(err){toast(err.message,5000)}finally{b.disabled=false}
 };
 document.addEventListener('click',ev=>{const b=ev.target.closest('#tabs button');if(b?.dataset.tab==='productivity'||b?.dataset.tab==='settings')load()});
})();
