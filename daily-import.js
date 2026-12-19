// Parse When I Work's Excel date serials as Cayman wall times. No second lunch deduction.
function dailyRows(sheets,asOf) {
 const sheet=sheets.find(s=>s.name==='Apex Group');
 if(!sheet)throw Error('Use Export All Timesheets (.xlsx) with the Apex Group worksheet.');
 const c=sheet.cells,columns={},rows=new Set(),entries=[],issues=[];
 for(const ref of Object.keys(c)){
  const m=/^([A-Z]+)(\d+)$/.exec(ref);if(!m)continue;
  if(m[2]==='1')columns[String(c[ref]).trim()]=m[1];else rows.add(+m[2]);
 }
 for(const label of ['First Name','Last Name','Date','Start Time','End Time','Unpaid Breaks','Regular','OT','Double OT','Job Site'])
  if(!columns[label])throw Error('Missing column '+label);
 const date=v=>Number.isFinite(v)&&v>40000&&v<70000?new Date(Math.round((v-25569)*86400)*1000).toISOString().slice(0,19):'';
 for(const i of rows){
  const get=k=>c[columns[k]+i],norm=FYProductivity.norm;
  if(!get('Date')&&!get('Start Time')&&!get('End Time'))continue;
  const person=[get('First Name'),get('Last Name')].join(' ').trim().replace(/\s+/g,' '),site=String(get('Job Site')||'').trim().replace(/\s+/g,' ');
  const day=date(get('Date')).slice(0,10),start=date(get('Start Time')),end=date(get('End Time'));
  const [reg,ot,double,break_min]=['Regular','OT','Double OT','Unpaid Breaks'].map(k=>Number(get(k)??0));
  const issue=reason=>issues.push([i,person,day,reason].join(' · '));
  if(!day||day<FYProductivity.start||day>FYProductivity.end||day>asOf){issue('Outside current FY to date');continue}
  if(!norm(person)||!get('Last Name')||!get('First Name')||!start||start.slice(0,10)!==day||!end||end<=start){issue('Check name or incomplete times');continue}
  const duration=(Date.parse(end+'Z')-Date.parse(start+'Z'))/36e5;
  if(![reg,ot,double,break_min].every(n=>Number.isFinite(n)&&n>=0)||duration>24||reg+ot+double<=0||Math.abs(duration-reg-ot-double-break_min/60)>0.05){issue('Check duration, break or overtime');continue}
  entries.push({person,day,site,start:start+'-05:00',end:end+'-05:00',reg,ot,double,break_min,company:'Apex Group',codes:FYProductivity.refs(site),ap:FYProductivity.refs(site,'AP')});
 }
 return {entries,issues};
}
function reconcileDaily(parsed,packet,live,labour,asOf){
 const {entries,issues}=parsed,rows={},seen=new Map(),norm=FYProductivity.norm;
 const id=r=>JSON.stringify([norm(r.person),r.day,Date.parse(r.start)]);
 const same=(a,b)=>Date.parse(a.end)===Date.parse(b.end)&&norm(a.site)===norm(b.site)&&['reg','ot','double','break_min'].every(k=>+a[k]===+b[k]);
 let duplicates=0;
 for(const r of Object.values(packet.source.hours||{}))seen.set(id(r),r);
 entries.forEach((r,i)=>{
  const old=seen.get(id(r));
  if(old&&same(old,r)){duplicates++;return}
  if(old){issues.push(r.person+' · '+r.day+' · Changed entry, review original');delete rows[old.temp];return}
  const key='preview:'+i;
  seen.set(id(r),{...r,temp:key});rows[key]=r;
 });
 const model=FYProductivity.model({...packet,source:{...packet.source,hours:{...packet.source.hours,...rows}}},live,labour,asOf);
 const ready=[],totals=new Map();
 for(const r of model.allocations.filter(x=>Object.hasOwn(rows,x.id))){
  const reason=r.blocked||(r.p.startsWith('wiw:')?'Match employee to Clock before importing':'')||(!/^SG-\d+$/.test(r.key)?'No unique sales order':'');
  if(reason){issues.push([r.day,r.person,r.site,reason].join(' · '));continue}
  ready.push(rows[r.id]);totals.set(r.key,(totals.get(r.key)||0)+FYProductivity.hours(r));
 }
 return {ready,totals,issues,duplicates};
}
if(typeof document!=='undefined'){
 const input=$('wiw-import'),panel=$('wiw-review');
 input.onchange=async()=>{
  const file=input.files[0];if(!file)return;
  input.value='';input.disabled=true;panel.textContent='Checking timesheet against Clock…';
  try{
   const parsed=dailyRows(await readXlsx(await file.arrayBuffer()),today());
   await fetchJobHours(true);
   if(WIWERR||!WIWPK)throw Error('Could not verify existing hours. Refresh and try again.');
   const {ready,totals,issues,duplicates}=reconcileDaily(parsed,WIWPK,ALLR,LAB,today());
   panel.innerHTML='<div class="card"><b>Apex Group · '+ready.length+' new entries · '+duplicates+' duplicates · '+issues.length+' skipped</b><p>Only matched entries will be added to job hours. Other worksheets and attendance approvals are unchanged.</p>'+
    [...totals].map(([k,v])=>esc(k)+' +'+v.toFixed(2)+' h').join(' · ')+
    (issues.length?'<details><summary>Review skipped rows</summary><div style="max-height:180px;overflow:auto">'+issues.map(esc).join('<br>')+'</div></details>':'')+
    '<div class="bar"><button class="btn pri" '+(!ready.length?'disabled':'')+'>Import matched hours</button><button class="btn">Cancel</button></div><p role="alert"></p></div>';
   const [save,cancel]=panel.querySelectorAll('button');cancel.onclick=()=>panel.replaceChildren();
   save.onclick=async()=>{
    input.disabled=save.disabled=cancel.disabled=true;
    try{
     const result=await rpc('clock_import_wiw',{p_code:CODE,p_rows:ready});
     panel.textContent=result.added+' entries added · '+result.skipped+' skipped on recheck.';
     ALLJ=null;WIWPK=null;document.dispatchEvent(new Event('ledgerChanged'));await loadJobHours();
    }catch(e){panel.querySelector('[role=alert]').textContent=e.message;cancel.disabled=false}
    finally{input.disabled=false}
   };
  }catch(e){panel.textContent=e.message}
  finally{input.disabled=false}
 };
}
