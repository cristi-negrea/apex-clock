// Only staff shell assets enter Cache Storage. A device stores one session-bound snapshot.
// Each unsent action has its own durable key, never a copy of the login token.
const clockMobile=(()=>{
 let install,owner,session,cacheOnly=false,busy=false;
 // Serialize a reconnect and a punch across tabs. Server receipts are the final deduplication check.
 const exclusive=fn=>navigator.locks?navigator.locks.request('apex-punch',fn):fn();
 const pendingKey='apex.snapshot';
 const prefix=id=>'apex.op.'+id+'.';
 const list=id=>Object.keys(localStorage).filter(k=>k.startsWith(prefix(id))).map(k=>JSON.parse(localStorage[k])).sort((a,b)=>a.at.localeCompare(b.at));
 const save=o=>localStorage.setItem(prefix(o.owner)+o.id,JSON.stringify(o));
 const remove=o=>localStorage.removeItem(prefix(o.owner)+o.id);
 const identity=m=>m.kind+':'+m.id;
 async function fingerprint(t){
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(t));
  return [...new Uint8Array(hash)].join('.');
 }
 function clear(){
  localStorage.removeItem(pendingKey);owner=null;session=null;lastSummary=null;
  $('mobileStatus').replaceChildren();$('staffAlerts').replaceChildren();$('deviceNote').replaceChildren();
  $('deviceAlerts').checked=false;
 }
 function notice(m){
  const el=$('mobileStatus'),pending=list(owner),waiting=pending.filter(o=>!o.sent);
  const items=[];
  if(cacheOnly)items.push('Offline · saved schedule from '+fmtDate(m.saved)+' '+fmtTime(m.saved));
  if(waiting.length)items.push(waiting.length+' pending sync');
  if(pending.length>waiting.length)items.push((pending.length-waiting.length)+' awaiting office review');
  el.innerHTML=items.map(esc).join(' · ')+(items.length?' <button class="link" id="retryClock">Retry</button>':'')+
   pending.map(o=>`<div>${esc(o.data.action)} · ${fmtDate(o.at)} ${fmtTime(o.at)} ${esc(o.issue||'')}</div>`).join('');
  if($('retryClock'))$('retryClock').onclick=()=>loadMe();
 }
 function overlay(m,o){
  const a=o.data.action,at=o.at;
  if(m.kind==='sub'){
   m.status=a==='in'?{in:true,since:at,tech:m.techs.find(t=>t.id===o.data.tech)?.name||'Pending'}:{in:false};
  }else{
   const open=m.entries.find(e=>!e.end_at);
   if(open&&Date.parse(open.start_at)>Date.parse(at))return;
   if(open)open.end_at=at;
   if(a!=='end')m.entries.push({id:o.id,start_at:at,end_at:null,job_id:o.data.job,job:o.data.job_name||m.jobs.find(j=>j.id===o.data.job)?.name||'Pending',break_min:0});
  }
 }
 async function transmit(o,delayed){
  if(session!==tok()||owner!==o.owner)throw Error('Sign in again before syncing.');
  const result=await rpc('clock_submit_event',{p_token:session,p_operation:o.id,p_at:o.at,p_payload:o.data,p_delayed:delayed});
  if(!result?.at)throw Error('No receipt. Pending sync.');
  if(result.pending){
   o.sent=true;o.issue='';save(o);
  }else{
   // If connectivity drops before the next sheet refresh, preserve the confirmed clock state.
   try{
    const snap=JSON.parse(localStorage.getItem(pendingKey)||'null');
    if(snap&&session===tok()&&identity(snap.data)===o.owner&&snap.hash===await fingerprint(session)){
     snap.last={...o,at:result.at};
     if(session===tok())localStorage.setItem(pendingKey,JSON.stringify(snap));
    }
   }catch{toastMobile('Refresh online to update the cached clock.')}
   remove(o);
  }
  return result;
 }
 async function read(t){
  const hash=await fingerprint(t);
  let m,last;
  try{
   m=await rpc('clock_mobile_sheet',{p_token:t});
   if(!m?.kind)throw Error('No staff data.');
   cacheOnly=false;
  }catch(e){
   if(e.code==='signed_out'){clear();throw e}
   const snap=JSON.parse(localStorage.getItem('apex.snapshot')||'null');
   if(!e.retryable||snap?.hash!==hash||Date.now()-snap.saved>7*864e5)throw e;
   m=snap.data;m.saved=snap.saved;last=snap.last;cacheOnly=true;
   if(caymanDay(snap.saved)!==todayYmd()&&m.jobs){
    const todayJobs=new Set(m.shifts.filter(x=>caymanDay(x.starts_at)===todayYmd()).map(x=>x.job_id));
    for(const job of m.jobs)job.today=todayJobs.has(job.id);
   }
  }
  if(!t||t!==tok())throw Error('Session changed.');
  owner=identity(m);session=t;
  if(!cacheOnly){
   let changed=false;
   for(const o of list(owner)){
    if(o.sent){
     if(Array.isArray(m.pending_ids)&&!m.pending_ids.includes(o.id))remove(o);
     continue;
    }
    try{await transmit(o,true);changed=true}
    catch(e){if(e.code==='signed_out')throw e;o.issue=e.message;save(o);break}
   }
   if(changed){
    try{m=await rpc('clock_mobile_sheet',{p_token:t})}
    catch(e){
     if(!e.retryable)throw e;
     cacheOnly=true;m.saved=Date.now();
     last=JSON.parse(localStorage.getItem(pendingKey)||'null')?.last;
    }
   }
   if(t!==tok()||owner!==identity(m))throw Error('Session changed.');
   if(!cacheOnly)try{localStorage.setItem('apex.snapshot',JSON.stringify({hash,saved:Date.now(),data:m}))}
   catch{localStorage.removeItem('apex.snapshot');toastMobile('Storage full. Offline schedule unavailable.')}
  }
  notice(m);
  const pending=list(owner);
  if(last||pending.length)m.confirmed=structuredClone(m);
  if(last&&last.owner===owner)overlay(m,last);
  let start=0;
  for(let i=0;i<pending.length;i++){
   const o=pending[i];
   if(o.sent&&caymanDay(o.at)<todayYmd()&&['end','out'].includes(o.data.action))start=i+1;
  }
  for(const o of pending.slice(start))overlay(m,o);
  alerts(m);
  return m;
 }
 async function submit(args){
  if(busy||loadingSheet)throw Error('Saving or refreshing. Please wait.');
  const at=new Date().toISOString();
  busy=true;
  try{return await exclusive(()=>record(args,at))}
  finally{busy=false}
 }
 async function record(args,at){
  if(!ME||session!==tok()||identity(ME)!==owner)throw Error('Refresh your shift before punching.');
  const data=Object.fromEntries(Object.entries(args).filter(([k])=>k!=='p_token').map(([k,v])=>[k.slice(2),v]));
   const previous=list(owner).at(-1);
   if(previous&&caymanDay(previous.at)===todayYmd()&&previous.data.action===data.action&&previous.data.job===data.job&&previous.data.job_name===data.job_name)throw Error('Already pending. Refresh to see the last action.');
   const o={owner,id:crypto.randomUUID(),at,data};
   save(o);
   if((!previous||(previous.sent&&caymanDay(previous.at)!==todayYmd()))&&!cacheOnly&&navigator.onLine){
    try{return await transmit(o,false)}
    catch(e){
     if(e.code==='signed_out')throw e;
     if(!e.retryable&&!e.message.startsWith('No receipt')){remove(o);throw e}
    }
   }
   return {at:o.at,pending:true,local:true};
 }
 function toastMobile(msg){$('deviceNote').textContent=msg}
 let lastSummary;
 function alerts(m){
  const key='apex.notice.'+owner;
  const config=JSON.parse(localStorage.getItem(key)||'{}');
  for(const check of document.querySelectorAll('[data-alert]')){
   const k=check.dataset.alert;check.checked=!!config[k];
   check.onchange=()=>{config[k]=check.checked;localStorage.setItem(key,JSON.stringify(config));alerts(m)};
  }
  const lines=[];
  const shifts=m.shifts.filter(s=>caymanDay(s.starts_at)===todayYmd());
  if(config.schedule&&shifts.length)lines.push('Today · '+shifts.map(s=>fmtTime(s.starts_at)+' '+(s.job||'')).join(', '));
  const open=m.kind==='tech'?m.entries.some(e=>!e.end_at):m.status?.in;
  if(config.attendance&&shifts.length){
   const now=Date.now();
   if(open&&shifts.every(s=>Date.parse(s.ends_at)<now))lines.push('Scheduled time has ended. Check your clock-out.');
   if(!open&&shifts.some(s=>Date.parse(s.starts_at)<=now&&Date.parse(s.ends_at)>now))lines.push('Scheduled now · check your clock-in.');
  }
  if(config.correction&&m.requests?.length)lines.push('Corrections · '+m.requests.filter(r=>!r.resolved).length+' pending, '+m.requests.filter(r=>r.resolved).length+' resolved');
  const summary=lines.join(' · ');
  $('staffAlerts').textContent=summary;
  const device=$('deviceAlerts'),flag=key+'.device';
  device.checked=localStorage.getItem(flag)==='yes'&&window.Notification?.permission==='granted';
  device.onchange=async()=>{
   if(!device.checked){localStorage.removeItem(flag);return}
   const id=owner;
   try{
    const granted=await window.Notification?.requestPermission();
    if(id!==owner)return;
    if(granted!=='granted')throw Error('Device notifications unavailable. In-app alerts remain enabled.');
    localStorage.setItem(flag,'yes');
   }catch(e){device.checked=false;toastMobile(e.message)}
  };
  if(device.checked&&!cacheOnly&&summary&&summary!==lastSummary&&lastSummary!=null){
   const id=owner;
   navigator.serviceWorker?.getRegistration().then(reg=>{
    if(id===owner&&session===tok()&&device.checked&&reg)return reg.showNotification('Apex Clock',{body:'Check your schedule or timesheet for updates.',tag:'apex-staff'});
   }).catch(()=>toastMobile('Check device notification permissions.'));
  }
  lastSummary=summary;
 }
 function init(){
  if('serviceWorker' in navigator)navigator.serviceWorker.register('/sw.js').catch(()=>toastMobile('Offline installation unavailable.'));
  window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();install=e});
  if(navigator.standalone||matchMedia('(display-mode: standalone)').matches)$('addApp').hidden=true;
  window.addEventListener('appinstalled',()=>{$('addApp').hidden=true;toastMobile('Installed')});
  $('addApp').onclick=async()=>{
   if(install){await install.prompt();install=null}
   else toastMobile('On iPhone use Safari → Share → Add to Home Screen. On Android use Chrome → Install app.');
   navigator.storage?.persist?.().catch(()=>{});
  };
  const retry=()=>{if(!busy&&ME&&session===tok()&&!document.hidden&&(cacheOnly||list(owner).some(o=>!o.sent)))loadMe()};
  window.addEventListener('online',retry);
  setInterval(()=>{
   if(!ME||session!==tok()||document.hidden||busy)return;
   if(navigator.onLine&&(cacheOnly||list(owner).some(o=>!o.sent)))retry();
   else alerts(ME);
  },60000);
  // Refresh alert data on an idle, visible clock without interrupting selections or drafts.
  setInterval(async()=>{
   if(!ME||session!==tok()||!navigator.onLine||busy||loadingSheet||document.hidden||cacheOnly||
    !$('s-done').classList.contains('hidden')||!document.querySelector('[data-alert]:checked')||list(owner).length)return;
   const token=session;
   try{
    const m=await rpc('clock_mobile_sheet',{p_token:token});
    if(token!==tok()||busy||loadingSheet||identity(m)!==owner)return;
    const updated=JSON.stringify(m.shifts)!==JSON.stringify(ME.shifts);
    ME.requests=m.requests;ME.shifts=m.shifts;
    if(updated)renderSched();
    alerts(ME);
    if(updated)toastMobile('Schedule changed. Refresh before punching.');
   }catch(e){if(e.code==='signed_out'&&token===tok())signOut()}
  },300000);
  window.addEventListener('storage',e=>{if(e.key===TOK_KEY)location.reload()});
 }
 return {init,read:t=>exclusive(()=>read(t)),submit,clear};
})();
