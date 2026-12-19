// FY 2026/27: private historical records and existing live costing segments. No writes to clock punches.
const FYProductivity=(()=>{
 const start='2026-04-01', end='2027-03-31';
 const norm=s=>String(s??'').trim().replace(/\s+/g,' ').toLowerCase();
 const refs=(s,p='SG')=>[...new Set([...String(s??'').matchAll(new RegExp('(?:^|[^A-Z0-9])'+p+'\\s*-\\s*(\\d+)','gi'))].map(m=>p+'-'+m[1]))];
 const hours=r=>+r.reg + +r.ot + +(r.double||0);
 const inFY=d=>d>=start&&d<=end;
 function stockFor(j,liveJobs){
  const job=j.liveJob,items=job?.stock_items;
  if(!job?.active||job.zoho_number!==j.key||!Array.isArray(items)||!items.length)return null;
  const ids=new Set(),value=Number(job.stock_value);
  let cents=0,verified=Number.isFinite(value)&&value>0;
  for(const i of items){
   const codes=refs([i.sku,i.name].join(' '));
   if(!i.id||ids.has(i.id)||codes.length!==1||codes[0]!==j.key||
      !['valuation','landed'].includes(i.src)||!(+i.qty>0)||!(+i.value>0))verified=false;
   ids.add(i.id);
   cents+=Math.round(+i.value*100);
  }
  if(cents!==Math.round(value*100)||[...liveJobs.values()].some(other=>other!==job&&other.active&&
    (other.zoho_number===j.key||other.stock_items?.some(i=>ids.has(i.id)))))verified=false;
  return {items,value,verified};
 }
 function model(packet,live,labour,asOf=end){
  const src=packet.source||{}, orders=src.orders||{}, invoices=src.invoices||{}, mats=src.materials||{}, hist=src.hours||{}, projects=src.projects||{};
  const map=new Map((packet.mappings||[]).map(m=>[m.kind+'|'+m.source_key,m.target]));
  const jobs=new Map(), people=new Map(), livePeople=new Map(), liveJobs=new Map(), allocations=[], held=[], materialReview=[], invoiceReview=[];
  const get=(kind,k)=>map.get(kind+'|'+k);
  for(const [role,arr] of [['tech',live.techs||[]],['sub',live.subs||[]]])for(const p of arr)livePeople.set(role+':'+p.id,p.name);
  for(const j of live.jobs||[])liveJobs.set('job:'+j.id,j);
  const staff=new Map();
  for(const [role,arr] of [['tech',live.techs||[]],['sub',live.subs||[]]])for(const p of arr)if(p.rate!=null&&p.rate!=='')staff.set(role+':'+p.id,+p.rate);
  const name=p=>livePeople.get(p)||p.replace(/^wiw:/,'');
  function personKey(r){const n=norm(r.person),chosen=get('person',n);if(chosen==='historical')return 'wiw:'+n;if(chosen&&livePeople.has(chosen))return chosen;const matches=[...livePeople].filter(([_,v])=>norm(v)===n);return matches.length===1?matches[0][0]:'wiw:'+n}
  function person(k,n){if(!people.has(k))people.set(k,{key:k,name:n||name(k),reg:0,ot:0,double:0,historical:0,live:0,unallocated:0,missing:0,cost:0});return people.get(k)}
  function job(k){if(!jobs.has(k)){const o=orders[k],j=liveJobs.get(k)||[...liveJobs.values()].find(x=>x.zoho_number===k);jobs.set(k,{key:k,name:o?.name||j?.name||k,order:o||null,liveJob:j||null,value:o&& !['void','draft'].includes(o.status)?+o.value:null,revenue:null,material:null,matIssues:0,reg:0,ot:0,double:0,historical:0,live:0,prior:0,priorCost:0,priorMissing:0,cost:0,missing:0,people:new Map(),rows:[]})}return jobs.get(k)}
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
  // When I Work sometimes drops the AP prefix but keeps the unit, site and APX reference.
  const siteKey=s=>norm(s).replace(/^ap\s*-\s*\d+\b/,'').replace(/[^a-z0-9]+/g,' ').trim();
  const bySite=new Map(),byRef=new Map();
  for(const [k,o] of Object.entries(orders)){
   for(const raw of [o.project,o.ref]){
    const key=siteKey(raw), ids=key.match(/\bapx\d+\b/g)||[];
    for(const [index,label] of [[bySite,key],...ids.map(id=>[byRef,id])]){
     if(!label)continue;
     if(!index.has(label))index.set(label,new Set());
     index.get(label).add(k);
    }
   }
  }
  function allocation(k,r){
   const m=get('entry',k)||get('site',norm(r.site));
   if(m&&valid(m))return m;
   const usual=resolve(r.site,r.codes,r.ap);
   if(usual!=='unallocated'||r.codes?.length||r.ap?.length)return usual;
   const key=siteKey(r.site),ids=key.match(/\bapx\d+\b/g)||[],matches=bySite.get(key);
   if(ids.length!==1||key===ids[0]||matches?.size!==1||byRef.get(ids[0])?.size!==1)return usual;
   const [candidate]=matches;
   return valid(candidate)?candidate:usual;
  }
  for(const [id,v] of Object.entries(invoices)){
   if(v.codes.length===1&&valid(v.codes[0])&&+v.value!==0){const j=job(v.codes[0]);j.revenue=(j.revenue??0)+Number(v.value)}
   else if(+v.value!==0)invoiceReview.push(v);
  }
  for(const [id,v] of Object.entries(mats)){
   if(v.status==='matched'&&v.codes.length===1&&valid(v.codes[0])){const j=job(v.codes[0]);j.material=(j.material??0)+Number(v.cost)}
   else{
    materialReview.push(v);
    const code=v.codes?.[0];
    if(v.codes?.length===1&&/^SG-[0-9]+$/.test(code)&&!orders[code]){
     const pending=job(code);
     pending.name=pending.liveJob?.name||v.name||code;
     pending.order={carry:true,reviewOnly:true,status:'Material review',title:v.sku,day:'No FY order'};
    }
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
   const dated=rate(p,r.day),base=dated?.rate??staff.get(p),chosen=packet.budgets?.[k]?.overrides?.['rate:'+p]??base;
   const rateRec=chosen==null?null:{rate:+chosen,ot:dated?.ot??1.5,double_ot:dated?.double_ot??2};
   const h=hours(r),c=rateRec?h?+r.reg*+rateRec.rate + +r.ot*+rateRec.rate*+rateRec.ot + +(r.double||0)*+rateRec.rate*+rateRec.double_ot:0:0;
   const earlier=source==='prior',pr=earlier?null:person(p,r.person),j=job(k),missing=rateRec?0:h;
   if(earlier){j.priorCost+=c;j.priorMissing+=missing}
   for(const q of earlier?[j]:[pr,j]){q.reg+=+r.reg;q.ot+=+r.ot;q.double+=+(r.double||0);q[source]+=h;q.cost+=c;q.missing+=missing}
   if(k==='unallocated'||k==='indirect')pr.unallocated+=h;
   j.people.set(p,(j.people.get(p)||0)+h);j.rows.push({...r,p,source,key:k,base:base??null,cost:rateRec?c:null,rate:rateRec?.rate??null});
  }
  const byIdentityDay=new Map();
  for(const [id,r] of Object.entries(hist)){const key=personKey(r)+'|'+r.day; if(!byIdentityDay.has(key))byIdentityDay.set(key,[]);byIdentityDay.get(key).push([id,r])}
  for(const [id,r] of Object.entries(hist)){
   // Only reviewed links from the earlier export can add hours to an existing job.
   if(r.day<start&&r.day>='2025-04-01'&&r.priorJob&&r.company==='Apex Group'&&orders[r.priorJob]&&valid(r.priorJob)){
    const p=personKey(r),dayRows=byIdentityDay.get(p+'|'+r.day);
    if(r.invalid||r.conflict||!r.start||!r.end||r.start>=r.end||dayRows.some(([other,x])=>other!==id&&x.start<r.end&&r.start<x.end))continue;
    add(r,r.priorJob,p,'prior');
    continue;
   }
   if(!inFY(r.day)||r.day>asOf)continue;
   const p=personKey(r),k=allocation(id,r);
   const aliasConflict=r.start&&r.end&&byIdentityDay.get(p+'|'+r.day).some(([other,x])=>other!==id&&x.start&&x.end&&r.start<x.end&&x.start<r.end&&x.company===r.company);
   const blocked=(r.conflict||aliasConflict)?'Invalid or overlapping source entry':(r.company==='G-Tech'||(r.company==='No Schedule'&&!(get('entry',id)&&k!=='unallocated')))?'Separate company / no schedule':occupied.has(p+'|'+r.day)?'Live clock exists on this day':(!get('person',norm(r.person))&&[...livePeople].filter(([_,n])=>norm(n)===norm(r.person)).length>1)?'Ambiguous employee identity':'';
   const row={...r,id,p,key:k,blocked};allocations.push(row);person(p,r.person);
   if(blocked){held.push(row);continue}
   if(!orders[k]&&![...liveJobs.values()].some(x=>x.active&&x.zoho_number===k)&&k!=='indirect'){row.key='unallocated'}
   add(r,row.key,p,'historical');
  }
  for(const j of jobCosting(live,{from:start,to:asOf},labour,{tech:id=>name('tech:'+id),sub:id=>name('sub:'+id)})){
   const mapped=get('site',norm(j.job));const resolved=mapped&&valid(mapped)?mapped:resolve(j.job,refs(j.job),refs(j.job,'AP'),j.job_id);const k=orders[resolved]||[...liveJobs.values()].some(x=>x.active&&x.zoho_number===resolved)||resolved==='indirect'?resolved:'unallocated';
   for(const s of j.segs)add({day:s.day,person:s.name,reg:s.reg,ot:s.ot,double:0,site:j.job},k,s.pid,'live');
  }
  for(const j of jobs.values())j.stock=stockFor(j,liveJobs);
  return {jobs:[...jobs.values()],people:[...people.values()],allocations,held,materialReview,invoiceReview,livePeople,liveJobs,rate,source:src};
 }
 return {model,norm,hours,start,end,refs};
})();
if(typeof module!=='undefined')module.exports=FYProductivity;
if(typeof document!=='undefined')(()=>{
 let packet,live,labour,model,pending,mode='jobs',page=0,detailKey=null;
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
 let sortKey='day',direction=-1,visible=[];
 const columns={key:'Sales order',name:'Customer & work',value:'SO value',revenue:'FY invoiced',hours:'Worked h',budget:'Budget h',material:'Materials',labour:'Labour',total:'Total cost',profit:'FY profit'};
 // Add the amounts shown in the comparison, rounding each category once.
 const sumMoney=(...items)=>items.reduce((n,v)=>n+valueCents(v),0)/100;
 function costSummary(list,group=false){
  const pairs=group?list.filter(x=>x.estimated!=null&&x.total!=null):list;
  const sum=k=>pairs.length&&pairs.every(x=>x[k]!=null)?pairs.reduce((n,x)=>n+valueCents(x[k]),0)/100:null;
  const estimate=sum('estimated'),actual=sum('total');
  const delta=estimate==null||actual==null?null:(valueCents(actual)-valueCents(estimate))/100;
  const pct=estimate>0&&delta!=null?' ('+(Math.abs(delta)*100/estimate).toFixed(1)+'%)':'';
  const result=delta==null?(group?'No comparable jobs':estimate==null?'Cost sheet needed':'Costs incomplete'):
   delta===0?'On budget':cash(Math.abs(delta))+(delta<0?' under':' over')+pct;
  const count=group?'<small>'+pairs.length+' of '+list.length+' jobs compared · '+(list.length-pairs.length)+' excluded without both totals</small>':'';
  return '<section class="fy-cost-total" aria-label="Cost comparison total"><div><strong>'+(group?'Filtered total':'Total cost')+'</strong>'+count+'</div>'+
   '<div><small>Cost sheet</small><strong>'+cash(estimate)+'</strong></div><div><small>Actual so far</small><strong>'+cash(actual)+'</strong></div>'+
   '<div><small>Against budget</small><strong style="color:'+(delta<0?'#137452':delta>0?'#ad4527':'inherit')+'">'+result+'</strong></div></section>';
 }
 function metrics(j){
  const b=packet.budgets?.[j.key]||{}, sheet=b.sheet||j.liveJob?.estimate;
  const est=sheet?.sheets?.some(s=>s.used)?estimateTotals(sheet.sheets):null;
  const inputs=b.inputs||{}, calc=j.liveJob?.calc||{};
  const override=inputs.materials??(calc.materials===''?null:calc.materials);
  // Stock is a temporary project cost. Never add it to invoiced materials or recognise it as FY expense.
  const usesStock=override==null&&!j.matIssues&&j.material==null&&!!j.stock?.verified;
  const material=override!=null?+override:j.matIssues?null:usesStock?j.stock.value:j.material;
  const labour=h(j)&&!j.missing?j.cost:null;
  const other=+(inputs.other??calc.other??0),consumables=+(inputs.consumables??0);
  const estimated=est?sumMoney(est.landed,est.labour,est.bucking,est.extras):null;
  const total=material==null||labour==null?null:sumMoney(material,labour,other,consumables);
  const manual=b.overrides||{},value=manual.value?.amount??j.value,revenue=manual.revenue?.amount??j.revenue;
  const fyLabour=j.historical+j.live>0&&j.missing-j.priorMissing<1e-7?j.cost-j.priorCost:null;
  const fyTotal=usesStock||material==null||fyLabour==null?null:sumMoney(material,fyLabour,other,consumables);
  const profit=fyTotal!=null&&revenue!=null?(valueCents(revenue)-valueCents(fyTotal))/100:null;
  return {j,usesStock,fyLabour,fyTotal,key:j.key,day:/^\d{4}-\d{2}-\d{2}$/.test(j.order.day)?j.order.day:null,name:j.name,value,revenue,manual,hours:h(j),budget:est?.labour_hrs,material,labour,total,estimated,profit,est,sheet,inputs,override,other,consumables,progress:inputs.progress??calc.pct};
 }
 // The list shows jobs with a cost sheet, plus jobs added by hand, minus jobs removed by hand.
 const hasSheet=j=>!!(packet.budgets?.[j.key]?.sheet||j.liveJob?.estimate)?.sheets?.some(s=>s.used);
 const listed=j=>{if(!j.order||j.key==='unallocated'||j.key==='indirect')return false;const l=packet.budgets?.[j.key]?.listed;return l===true||(l!==false&&hasSheet(j))};
 const jobsListed=j=>!!packet.budgets?.[j.key]?.jobs_listed;
 async function setJobsListed(k,on){
  await rpc('clock_jobs_list',{p_code:CODE,p_job:k,p_listed:on});
  ((packet.budgets??={})[k]??={}).jobs_listed=on;
  document.dispatchEvent(new CustomEvent('jobsListChanged',{detail:{job:k,listed:on}}));
  draw();
 }
 async function setListed(k,on){
  await rpc('clock_fy_list',{p_code:CODE,p_job:k,p_listed:on});
  ((packet.budgets??={})[k]??={}).listed=on;draw();
 }
 function addList(){
  const q=norm($('fy-add-q').value);
  const list=model.jobs.filter(j=>j.order&&!listed(j)&&j.key!=='unallocated'&&j.key!=='indirect').map(metrics)
   .filter(x=>!q||norm([x.key,x.name,x.j.order.ref,x.j.order.title,x.j.order.project,x.j.liveJob?.name].join(' ')).includes(q))
   .sort((a,b)=>(b.hours>0)-(a.hours>0)||b.key.localeCompare(a.key,undefined,{numeric:true}));
  $('fy-add-list').innerHTML=list.length?'<table class="fy-grid"><thead><tr><th>Sales order</th><th>Customer &amp; work</th><th>Worked h</th><th>SO value</th><th></th></tr></thead><tbody>'+list.slice(0,100).map(x=>'<tr><td><b>'+e(x.key)+'</b><small>'+e(x.j.order.day||'')+'</small></td><td><div>'+e(x.name)+'</div><small>'+e(x.j.order.title||x.j.liveJob?.name||x.j.order.ref||'')+'</small></td><td>'+fmt(x.hours)+'</td><td>'+cash(x.value)+'</td><td><button type="button" class="btn sm pri" data-fy-add="'+e(x.key)+'">Add</button></td></tr>').join('')+'</tbody></table>'+(list.length>100?'<p class="muted">Showing 100 of '+list.length+'. Search to narrow it down.</p>':''):'<p class="muted" style="padding:12px">No other jobs match.</p>';
 }
 $('fy-add').onclick=()=>{if(!model)return;$('fy-add-q').value='';addList();$('fy-add-dlg').showModal();$('fy-add-q').focus()};
 $('fy-add-q').oninput=addList;
 $('fy-add-list').addEventListener('click',async ev=>{const b=ev.target.closest('[data-fy-add]');if(!b)return;b.disabled=true;
  try{await setListed(b.dataset.fyAdd,true);toast(b.dataset.fyAdd+' added');addList()}catch(err){b.disabled=false;toast(err.message,5000)}});
 function jobList(){
  const q=norm($('fy-search').value), low=$('fy-min').value, high=$('fy-max').value, filter=$('fy-filter').value;
  visible=model.jobs.filter(listed).map(metrics).filter(x=>{
   const j=x.j;
   return (!q||norm([x.key,x.name,j.order.ref,j.order.title,j.order.project,j.order.address,j.order.rep,...(j.order.items||[]),...Object.values(model.source.invoices||{}).filter(v=>v.codes.includes(j.key)).map(v=>v.number),j.liveJob?.name,j.order.status,...j.rows.map(r=>r.site)].join(' ')).includes(q))
    &&(!low||x.value!=null&&x.value>=+low)&&(!high||x.value!=null&&x.value<=+high)
    &&(!filter|| (filter==='prior'?j.prior>0:filter==='carry'?j.order.carry:filter==='current'?!j.order.carry:filter==='missing'?!x.est:filter==='over'?x.budget!=null&&x.hours>x.budget:filter==='rates'?j.missing>0:j.order.status===filter));
  }).sort((a,b)=>{
   const x=a[sortKey],y=b[sortKey];
   if(sortKey==='day'){
    if(!x||!y)return Number(!x)-Number(!y);
    return direction*(x.localeCompare(y)||a.key.localeCompare(b.key,undefined,{numeric:true}));
   }
   if(x==null||y==null)return (x==null)-(y==null);
   return direction*(typeof x==='string'?x.localeCompare(y,undefined,{numeric:true}):x-y)||a.key.localeCompare(b.key);
  });
  const sum=k=>visible.reduce((n,x)=>n+(x[k]||0),0);
  $('fy-note').textContent=low&&high&&+low>+high?'Minimum exceeds maximum.':visible.length+' jobs (cost sheet uploaded or added by hand)   ·   SO '+cash(sum('value'))+'   ·   FY invoiced '+cash(sum('revenue'))+'   ·   '+fmt(sum('hours'))+' job hours (including '+fmt(visible.reduce((sum,x)=>sum+x.j.prior,0))+' before FY)   ·   '+visible.filter(x=>x.j.order.carry).length+' carryovers';
  const pageRows=pickRows(visible.map(x=>({search:q,cells:x})));
  const keys=Object.keys(columns);
  const sortButton=(k,title)=>'<button data-sort="'+k+'">'+title+(sortKey===k?direction>0?' ↑':' ↓':'')+'</button>';
  body.innerHTML='<table class="fy-grid"><thead><tr>'+keys.map(k=>{
   const active=sortKey===k||(k==='key'&&sortKey==='day');
   return '<th aria-sort="'+(active?direction>0?'ascending':'descending':'none')+'">'+sortButton(k,columns[k])+(k==='key'?'<br>'+sortButton('day','Order date'):'')+'</th>';
  }).join('')+'<th class="noprint"></th></tr></thead><tbody>'+pageRows.map(x=>{
   const j=x.j;
   return '<tr data-open="'+e(x.key)+'">'+keys.map(k=>{
    let cell=cash(x[k]);
    if(x.manual[k])cell+='<small class="fy-warn">Manual</small>';
    if(k==='key')cell='<button class="personlink">'+e(x.key)+'</button><small>'+e(j.order.day)+'</small><small>'+e(j.order.ref?.match(/QX[0-9]+/i)?.[0]||'')+'</small>';
    if(k==='name')cell='<div title="'+e(x.name)+'">'+e(x.name)+'</div><small>'+e(j.order.title||j.liveJob?.name||j.order.ref)+'</small><small>'+e([j.order.carry?'Carryover':'',j.order.status.replaceAll('_',' '),j.order.project||j.order.address||j.order.ref].filter(Boolean).join(' · '))+'</small>';
    if(k==='hours')cell=fmt(x.hours)+(j.prior?'<br><small>'+fmt(j.prior)+' before FY</small>':'');
    if(k==='budget')cell=x.est?fmt(x.budget):'<span class="fy-link">Add sheet</span>';
    if(k==='labour'&&j.missing)cell='<small class="fy-warn">Rate required</small>';
    if(k==='material'&&x.usesStock)cell+='<small>Zoho stock</small>';
    if(k==='material'&&x.material==null&&(j.matIssues||j.stock))cell='<small class="fy-warn">Review</small>';
    return '<td class="'+(k==='hours'&&x.budget!=null&&x.hours>x.budget||k==='profit'&&x.profit<0?'fy-warn':'')+'">'+cell+'</td>';
   }).join('')+'<td class="noprint"><button type="button" class="btn sm '+(jobsListed(j)?'':'pri')+'" data-fy-jobs="'+e(x.key)+'" title="'+(jobsListed(j)?'Undo the manual Jobs inclusion. Other eligibility still applies.':'Add this job to the Jobs tab')+'">'+(jobsListed(j)?'✓ Jobs':'+ Jobs')+'</button> <button type="button" class="btn sm fy-remove" data-fy-remove="'+e(x.key)+'" title="Remove '+e(x.key)+' from this list">✕</button></td></tr>';
  }).join('')+'</tbody></table>'+(!visible.length?'<p style="padding:12px">'+(model.jobs.some(listed)?'No jobs match these filters.':'No jobs on the list yet. Upload a cost sheet on a job or press <b>+ Add jobs</b>.')+'</p>':costSummary(visible,true));
 }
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
  $('fy-kpis').classList.toggle('hidden',mode==='jobs');
  $('fy-filterbar').querySelectorAll('label').forEach(el=>el.hidden=mode!=='jobs');
  $('fy-filterbar').querySelectorAll('label').forEach(el=>el.style.display=mode==='jobs'?'grid':'none');
  $('fy-export').classList.toggle('hidden',mode!=='jobs');
  $('fy-add').classList.toggle('hidden',mode!=='jobs');
  if(mode==='jobs')return jobList();
  if(mode==='people'){
   cols=['Employee','Regular h','OT h','Double OT h','Historical h','Live h','Total h','Indirect / unallocated h','Labour cost'];
   rows=people.sort((a,b)=>a.name.localeCompare(b.name)).map(p=>({search:p.name,cells:[e(p.name),fmt(p.reg),fmt(p.ot),fmt(p.double),fmt(p.historical),fmt(p.live),fmt(h(p)),fmt(p.unallocated),rateGap(p)]}));
  }else if(mode==='allocation'||mode==='held'){
   cols=['Employee','Date / local time','Site','Company','Break min','Reg / OT / double','Hours','Allocation / reason','Review'];
   rows=(mode==='held'?model.held:alloc).filter(r=>mode==='held'||!r.blocked).sort((a,b)=>a.site.localeCompare(b.site)||b.day.localeCompare(a.day)).map(r=>({search:[r.person,r.site,r.day,r.key,r.company,r.blocked].join(' '),cells:[e(r.person),e(r.day)+'<br>'+e(r.start?.slice(11,19)||'—')+'–'+e(r.end?.slice(11,19)||'—'),e(r.site||'(blank)'),e(r.company),fmt(r.break_min),[r.reg,r.ot,r.double].map(fmt).join(' / '),fmt(h(r)),e(r.blocked||label(r.key)),btn('entry',r.id,'Entry')+' '+(r.site?btn('site',r.site,'All site'): '')+' '+btn('person',r.person,'Person')]}));
  }else if(mode==='material'){
   cols=['SKU / item','Sales orders','Reported qty','FY invoice qty','Reported cost','Issue'];
   rows=model.materialReview.map(r=>({search:[r.name,r.sku,r.codes.join(' ')].join(' '),cells:[e(r.sku||'')+'<div>'+e(r.name)+'</div>',r.codes.map(code=>model.jobs.some(j=>j.key===code&&j.order)?btn('detail',code,code):e(code)).join(' '),fmt(r.qty),fmt(r.invoice_qty),cash(r.cost),e(r.status)]}));
  }else{
   cols=['Invoice','Date','Customer','Value','Issue'];rows=model.invoiceReview.map(v=>({search:v.number+' '+v.name,cells:[e(v.number),e(v.day),e(v.name),cash(v.value),e(v.codes.length?'Multiple / excluded orders':'Missing SO reference')]}));
  }
  body.innerHTML=table(cols,pickRows(rows));
  $('fy-note').textContent=mode==='held'?'Held records are retained but excluded from combined hours. G-Tech stays separate. Assign a No Schedule entry explicitly to include it in Apex hours. Live punches take precedence for the entire matched person/day.':mode==='allocation'?'Site mapping applies to all matching historical and live site labels. Use Entry to override one historical record. Recorded breaks and overtime are retained.':mode==='material'?'Only single-SG zero-value products with matching FY invoice quantities and references contribute matched costs. Unverified rows are held for review.':mode==='people'?'Totals exclude held records. Hourly rates are effective-dated in Settings → FY productivity rates.':'Nonzero invoices without one valid sales order are not included in job revenue.';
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
  const opts=kind==='person'?[['','Auto by exact name'],['historical','Historical only'],...[...model.livePeople].map(([k,n])=>[k,n])]:[['','Auto match'],['unallocated','Unallocated'],['indirect','Indirect activity'],...model.jobs.filter(j=>j.order&&!j.order.reviewOnly).map(j=>[j.key,label(j.key)+' · '+(j.order.title||'')])];
  select.innerHTML=options([...new Map(opts)],target);
  $('fy-map-save').onclick=async()=>{const b=$('fy-map-save');b.disabled=true;try{await save(kind,kind==='entry'?key:norm(key),{target:select.value});modal.close()}catch(err){toast(err.message,5000)}finally{b.disabled=false}};
  modal.showModal();
 }
 function details(k){
  const j=model.jobs.find(x=>x.key===k);if(!j)return;
  detailKey=k;
  const x=metrics(j),est=x.est,box=$('fy-detail-body'),modal=$('fy-detail');
  $('fy-detail-title').textContent=label(k);
  const jobsToggle=$('fy-jobs-toggle'),pinned=jobsListed(j);
  jobsToggle.textContent=pinned?'Undo Add to Jobs':'Add to Jobs';
  jobsToggle.title=pinned?'Remove the manual Jobs inclusion. Scheduled or in-stock jobs remain visible.':'Keep this job in the Jobs tab even without scheduled hours or stock.';
  jobsToggle.classList.toggle('pri',!pinned);
  jobsToggle.onclick=async()=>{jobsToggle.disabled=true;try{await setJobsListed(k,!pinned);details(k);toast((pinned?'Manual Jobs inclusion removed for ':'Added to Jobs: ')+k)}catch(err){jobsToggle.disabled=false;toast(err.message,5000)}};
  const rows=[],compare=(title,a,b,unit=cash,lower=true)=>{
   const diff=a==null||b==null?null:unit===cash?(valueCents(b)-valueCents(a))/100:b-a;
   rows.push([title,unit(a),unit(b),diff==null?'—':'<span style="color:'+(!diff?'inherit':(diff>0)===lower?'#ad4527':'#137452')+'">'+(diff>0?'+':'')+unit(diff)+'</span>']);
  };
  compare('Hours worked',x.budget,x.hours,fmt);
  if(est?.labour!=null&&x.budget)rows[rows.length-1][1]+=' <small class="muted" title="Cost sheet labour ÷ hours">('+cash(est.labour/x.budget)+'/h)</small>';
  if(x.labour!=null&&x.hours)rows[rows.length-1][2]+=' <small class="muted" title="Actual labour ÷ hours worked">('+cash(x.labour/x.hours)+'/h)</small>';
  compare('Labour cost',est?.labour,x.labour);
  compare('Landed materials'+(x.usesStock?'<br><small>Zoho stock · provisional</small>':''),est?.landed,x.material);
  compare('Consumables',est?.bucking,x.consumables);
  const extraLines=(x.sheet?.sheets||[]).filter(s=>s.used).flatMap(s=>s.extras||[]);
  const breakdown=extraLines.map(line=>e(line.label)+' · '+cash(line.amount)).join('<br>');
  compare('Other direct costs'+(breakdown?'<br><small>'+breakdown+'</small>':''),est?.extras||null,x.other);
  compare('Sales order value'+(x.manual.value?' · Manual':''),est?.total,x.value,cash,false);
  compare('Invoiced this FY'+(x.manual.revenue?' · Manual':''),null,x.revenue);
  if(j.prior){
   compare('FY costs only',null,x.fyTotal);
   compare('FY invoices less all recorded job costs',null,!x.usesStock&&x.total!=null&&x.revenue!=null?(valueCents(x.revenue)-valueCents(x.total))/100:null);
  }
  // Cost sheet profit = sheet project total less the sheet costs in the Total cost box.
  const estProfit=est?.total!=null&&x.estimated!=null?(valueCents(est.total)-valueCents(x.estimated))/100:null;
  compare('<b>FY profit on recorded costs</b>',estProfit,x.profit,cash,false);
  const pctFmt=v=>v==null?'—':(100*v).toFixed(1)+'%';
  compare('FY margin',estProfit!=null&&est.total?estProfit/est.total:null,x.profit!=null&&x.revenue?x.profit/x.revenue:null,pctFmt,false);
  const inputs=[['materials','Landed materials',x.override],['consumables','Consumables',x.inputs.consumables],['other','Other costs',x.inputs.other??j.liveJob?.calc?.other],['progress','Work complete (%)',x.progress]];
  const cards=[['Hours worked',fmt(x.hours)],['Hours remaining',x.est?fmt(x.budget-x.hours):'—'],['Labour budget used',x.budget?pctFmt(x.hours/x.budget):'—'],['Productivity',x.budget&&x.hours&&x.progress!=null?pctFmt(x.budget*x.progress/100/x.hours):'—']];
  const items=Object.values(model.source.materials||{}).filter(v=>v.codes.includes(k));
  const invoices=Object.values(model.source.invoices||{}).filter(v=>v.codes.includes(k));
  const amounts=[['value','Sales order'],['revenue','FY invoiced']];
  const rateRows=[...j.people].map(([p,v])=>{
   const person=model.people.find(x=>x.key===p)?.name||j.rows.find(r=>r.p===p)?.person||p,entries=j.rows.filter(r=>r.p===p);
   const defaults=[...new Set(entries.map(r=>cash(r.base)))].join(' / ');
   const key='rate:'+p,amount=x.manual[key];
   return [e(person),...['reg','ot','double'].map(key=>fmt(entries.reduce((s,r)=>s+Number(r[key]||0),0))),fmt(v),defaults,
    '<input style="width:96px" aria-label="Job rate for '+e(person)+'" name="'+e(key)+'" type="number" min="0" max="99999.99" step="0.01" placeholder="'+(defaults.includes('/')?'Varies':defaults)+'" value="'+(amount??'')+'">',
    entries.some(r=>r.cost==null)?'—':cash(entries.reduce((s,r)=>s+r.cost,0))];
  });
  box.innerHTML='<p>'+e([j.order.day,j.order.project,j.order.address,j.order.ref,j.order.rep,j.order.status.replaceAll('_',' ')].filter(Boolean).join(' · '))+' · KYD</p>'+
   '<p>'+e((j.order.items||[j.order.title]).join(' · '))+'</p>'+
   (j.order.reviewOnly?'<p class="fy-warn">Reference from Profit By Item. Enter a positive FY invoice total and note to include this job in Jobs. The material still needs verification.</p>':'')+
   (j.prior?'<p class="fy-warn"><b>'+fmt(j.prior)+' h before 1 Apr 2026</b> + '+fmt(j.historical+j.live)+' h this FY. Job costs include earlier labour ('+(j.priorMissing?'rates needed':cash(j.priorCost))+'). FY profit excludes earlier labour. Materials and invoices cover this FY only.</p>':j.order.carry?'<p class="fy-warn">Carryover · only FY hours and costs are available. The order and cost sheet cover the full job.</p>':'')+
   '<div class="kpis">'+cards.map(([l,v])=>'<div class="kpi"><small>'+l+'</small><div class="v">'+v+'</div></div>').join('')+'</div>'+
   '<div class="fy-sheet"><b>'+e(x.sheet?.file||'No cost sheet')+'</b> <label class="fy-link">'+(x.sheet?'Replace':'Upload')+' cost sheet (.xlsx)<input id="fy-file" type="file" accept=".xlsx"></label><div id="fy-preview"></div></div>'+
   (est&&x.value!=null&&valueCents(est.total)!==valueCents(x.value)?'<p class="fy-warn">Sales order differs from the cost sheet by '+cash(x.value-est.total)+'.</p>':'')+
   table(['Job comparison','Cost sheet','Actual so far','Difference'],rows)+costSummary([x])+
   '<p class="fy-warn">'+[j.missing?fmt(j.missing)+' hours need rates':!x.hours?'No hours allocated':'',x.material==null?'Material cost incomplete':x.override!=null?'Manual material cost used':'',j.matIssues?'Check material items below':''].filter(Boolean).join(' · ')+'</p>'+
   (j.stock?'<details '+(x.usesStock||x.material==null?'open':'')+'><summary>Zoho stock ('+j.stock.items.length+') · '+(x.usesStock?'Included in job cost only':x.material==null?'Review required':'Excluded from total')+'</summary>'+
    '<p class="muted">'+(x.usesStock?'Stock on hand is provisional. Matched material costs replace it. FY profit waits for recorded costs.':x.material==null?'Check the sales order, valuation and material matches before using this stock.':'Manual or recorded costs take priority. Stock is shown for reference.')+(j.liveJob.stock_at?' Checked '+e(fmtDate(j.liveJob.stock_at))+'.':'')+'</p>'+
    table(['SKU','Item','Qty','Source','Stock value'],j.stock.items.map(i=>[e(i.sku),e(i.name),fmt(i.qty),e(i.src),cash(i.value)]))+'</details>':'')+
   '<form class="bar" id="fy-adjust">'+inputs.map(([id,l,v])=>'<label>'+l+'<input type="number" min="0" step="0.01" '+(id==='progress'?'max="100"':'')+' name="'+id+'" value="'+e(v??'')+'" placeholder="'+(id==='materials'?'Automatic':id==='progress'?'0–100':'0.00')+'"></label>').join('')+'<button class="btn pri">Save costs & progress</button></form>'+
   '<p class="muted">Blank consumables and other costs count as zero. Check Materials before entering other costs to avoid counting an item twice. Productivity compares hours allowed for work completed with hours used. FY profit uses invoices less recorded costs. Unallocated time and credits can change it.</p>'+
   '<details open><summary>Employee hours · '+(j.prior?fmt(j.prior)+' before FY / ':'')+fmt(j.historical)+' FY imported / '+fmt(j.live)+' live</summary><form id="fy-job-rates">'+
   table(['Employee','Regular','OT','Double OT','Hours','Default/h','This job/h','Labour'],rateRows)+
   (rateRows.length?'<div class="bar"><button class="btn pri">Save job rates</button><small>Clear a rate and save to restore the dated FY rate or staff rate. Overtime multipliers still apply.</small></div>':'')+'</form></details>'+
   '<details '+(j.order.reviewOnly||x.manual.value||x.manual.revenue?'open':'')+'><summary>Edit sales order &amp; invoice values</summary><p class="muted">Manual amounts replace the imported totals for this job only. Clear an amount and save to restore its import.</p><form id="fy-amounts">'+
   amounts.map(([key,label])=>'<div class="bar"><label>'+label+' (KYD) · imported '+cash(j[key])+'<input type="number" step="0.01" min="0" name="'+key+'" placeholder="Imported" value="'+(x.manual[key]?.amount??'')+'"></label><label style="flex:1">Note for manual '+label.toLowerCase()+'<input style="width:100%" maxlength="500" name="'+key+'Note" value="'+e(x.manual[key]?.note||'')+'" placeholder="Reason or document reference"></label></div>').join('')+
   '<button class="btn pri">Save values</button></form></details>'+
   '<details><summary>Time entries ('+j.rows.length+')</summary>'+table(['Date','Employee','Source','Site','Break min','Regular','OT','Double OT','Hours','Rate'],j.rows.map(r=>[e(r.day),e(r.person),e(r.source==='prior'?'Before FY':r.source),e(r.site)+(r.source==='live'?' '+btn('site',r.site,'Map site'):''),fmt(r.break_min),fmt(r.reg),fmt(r.ot),fmt(r.double),fmt(h(r)),cash(r.rate)]))+'</details>'+
   '<details><summary>Profit By Item materials ('+items.length+')</summary>'+table(['SKU','Description','Status','Reported cost'],items.map(v=>[e(v.sku),e(v.name),e(v.status),cash(v.cost)]))+'</details>'+
   '<details><summary>Invoices ('+invoices.length+')</summary>'+table(['Number','Date','Status','Total'],invoices.map(v=>[e(v.number),e(v.day),e(v.status),cash(v.value)]))+'</details><div id="fy-error" role="alert"></div>';
  if(!modal.open)modal.showModal();modal.scrollTop=0;
  async function update(ev){
   ev.preventDefault();
   const form=ev.target,b=ev.submitter,changes={};
   for(const [key,v] of new FormData(form)){
    if(key.endsWith('Note'))continue;
    const note=form.elements.namedItem(key+'Note');
    if(note&&v!==''&&!note.value.trim()){note.setCustomValidity('Enter a note for this amount.');note.oninput=()=>note.setCustomValidity('');note.reportValidity();note.setCustomValidity('');return}
    const next=v===''?null:note?{amount:+v,note:note.value.trim()}:+v;
    if(next!== (x.manual[key]??null))changes[key]=next;
   }
   if(!Object.keys(changes).length)return;
   b.disabled=true;
   try{
    const result=await rpc('clock_fy_override',{p_code:CODE,p_job:k,p_changes:changes});
    ((packet.budgets??={})[k]??={}).overrides=result.overrides;
    recompute();if(modal.open&&box.contains(b))details(k);toast('Saved for '+k);
   }catch(err){b.disabled=false;toast(err.message,5000)}
  }
  $('fy-job-rates').onsubmit=update;
  $('fy-amounts').onsubmit=update;
  async function persist(data,b){
   b.disabled=true;
   try{
    await rpc('clock_fy_budget',{p_code:CODE,p_job:k,p_data:data});
    const budget=(packet.budgets??={})[k]??={};
    if(data.sheets)budget.sheet=data;else budget.inputs=data;
    draw();if(modal.open&&box.contains(b))details(k);
   }catch(err){if(box.contains(b))$('fy-error').textContent=err.message;b.disabled=false}
  }
  $('fy-adjust').onsubmit=ev=>{ev.preventDefault();persist(Object.fromEntries([...new FormData(ev.target)].map(([key,v])=>[key,v===''?null:+v])),ev.submitter)};
  $('fy-file').onchange=async ev=>{
   const f=ev.target.files[0],preview=$('fy-preview');preview.textContent='Reading workbook…';if(!f)return;
   try{
    const raw=await readXlsx(await f.arrayBuffer()),sheets=parseCostSheet(raw,f.name);
    if(!sheets.length)throw Error('Choose an Apex workbook with Landed KYD and Project Total rows.');
    preview.innerHTML=sheets.map((s,i)=>'<label><input type="checkbox" value="'+i+'" '+(s.used?'checked':'')+(s.invalid?' disabled':'')+'> '+e(s.name)+' · <span data-budget-hours="'+i+'">'+fmt(s.labour_hrs)+'</span> h · '+cash(s.landed)+' landed · '+(s.extras||[]).map(v=>e(v.label)+' '+cash(v.amount)+' · ').join('')+cash(s.total)+(s.invalid?' · Recalculate and save in Excel':'')+'</label>'+budgetRateField(s,i)).join('')+'<button class="btn pri" type="button">Save selected sheets</button>';
    const ratesValid=bindBudgetRates(preview,sheets);
    preview.querySelector('button').onclick=ev=>{
     preview.querySelectorAll('input[type=checkbox]').forEach(c=>sheets[c.value].used=c.checked&&!c.disabled);
     if(!ratesValid())return;
     if(!sheets.some(s=>s.used)){preview.insertAdjacentHTML('beforeend','<p>Select a valid sheet.</p>');return}
     persist({file:f.name,uploaded:new Date().toISOString(),sheets},ev.target);
    };
   }catch(err){preview.textContent=err.message}
  };
 }
 // Per-job productivity report downloads, built from the same figures as the job dialog.
 for(const [id,kind] of [['fy-report-xlsx','xlsx'],['fy-report-pdf','pdf']])$(id).onclick=()=>{
  const j=model?.jobs.find(x=>x.key===detailKey);if(!j)return;
  try{const report=JobReport.build(metrics(j),model);JobReport.save(JobReport[kind](report),JobReport.fileName(report,kind));toast((kind==='pdf'?'PDF':'Excel')+' report downloaded')}
  catch(err){toast('Export failed: '+err.message,5000)}
 };
 $('fy-detail').addEventListener('click',ev=>{const b=ev.target.closest('[data-fy-action]');if(b){ev.preventDefault();$('fy-detail').close();edit(b.dataset.fyAction,b.dataset.fyKey)}});
 root.addEventListener('click',async ev=>{
  const jobs=ev.target.closest('[data-fy-jobs]');
  if(jobs){const k=jobs.dataset.fyJobs,j=model.jobs.find(x=>x.key===k),on=!jobsListed(j);jobs.disabled=true;try{await setJobsListed(k,on);toast((on?'Added to Jobs: ':'Manual Jobs inclusion removed for ')+k)}catch(err){jobs.disabled=false;toast(err.message,5000)}return}
  const rm=ev.target.closest('[data-fy-remove]');
  if(rm){const k=rm.dataset.fyRemove;if(!confirm('Remove '+k+' from the Productivity list? Its cost sheet and figures are kept, and you can add it back with + Add jobs.'))return;
   rm.disabled=true;try{await setListed(k,false);toast(k+' removed from the list')}catch(err){rm.disabled=false;toast(err.message,5000)}return}
  const row=ev.target.closest('[data-open]');if(row){details(row.dataset.open);return}
  const b=ev.target.closest('button');if(!b)return;
  if(b.dataset.sort){direction=sortKey===b.dataset.sort?-direction:b.dataset.sort==='day'?-1:1;sortKey=b.dataset.sort;page=0;draw()}
  if(b.dataset.fyMode){if(mode!==b.dataset.fyMode)$('fy-search').value='';mode=b.dataset.fyMode;page=0;draw()}
  if(b.dataset.fyAction){if(b.dataset.fyAction==='detail')details(b.dataset.fyKey);else edit(b.dataset.fyAction,b.dataset.fyKey)}
 });
 $('fy-refresh').onclick=()=>load(true);
 $('fy-search').oninput=()=>{page=0;draw()};
 $('fy-prev').onclick=()=>{page=Math.max(0,page-1);draw()};
 $('fy-next').onclick=()=>{page++;draw()};
 for(const id of ['fy-min','fy-max','fy-filter'])$(id).oninput=$('fy-search').oninput;
 $('fy-reset').onclick=()=>{for(const id of ['fy-min','fy-max','fy-filter','fy-search'])$(id).value='';page=0;draw()};
 $('fy-export').onclick=()=>{
  const keys=Object.keys(columns);
  download('apex-jobs-kyd.csv',[[...Object.values(columns),'Pre-FY hours','FY hours','FY costs only','Manual SO note','Manual invoice note'],...visible.map(x=>[...keys.map(k=>typeof x[k]==='string'&&/^[=+@-]/.test(x[k])?"'"+x[k]:typeof x[k]==='number'?x[k].toFixed(2):x[k]),x.j.prior.toFixed(2),(x.j.historical+x.j.live).toFixed(2),x.fyTotal?.toFixed(2)??'',...['value','revenue'].map(k=>x.manual[k]?'Manual - '+x.manual[k].note:'')])]);
 };
 $('fy-rate-save').onclick=async()=>{
  const b=$('fy-rate-save'),p=$('fy-rate-person').value,d=$('fy-rate-date').value,r=$('fy-rate-value').value,o=$('fy-rate-ot').value,t=$('fy-rate-double').value;
  if(!p||!d||r===''||o===''||t===''||+r<0||+o<1||+t<1){toast('Enter a person, effective date and valid rates');return}
  b.disabled=true;try{await save('rate',p,{effective:d,rate:+r,ot:+o,double_ot:+t})}catch(err){toast(err.message,5000)}finally{b.disabled=false}
 };
 document.addEventListener('ledgerChanged',()=>{packet=null});
 document.addEventListener('click',ev=>{const b=ev.target.closest('#tabs button');if(b?.dataset.tab==='productivity'||b?.dataset.tab==='settings')load()});
})();
