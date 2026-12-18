// Only staff shell assets enter Cache Storage. A device stores one session-bound snapshot.
// Each unsent action has its own durable key, never a copy of the login token.
const clockMobile=(()=>{
 let install,owner,session,cacheOnly=false,busy=false;
 const prefix=id=>'apex.op.'+id+'.';
 const list=id=>Object.keys(localStorage).filter(k=>k.startsWith(prefix(id))).map(k=>JSON.parse(localStorage[k])).sort((a,b)=>a.at.localeCompare(b.at));
 const save=o=>localStorage.setItem(prefix(o.owner)+o.id,JSON.stringify(o));
 const remove=o=>localStorage.removeItem(prefix(o.owner)+o.id);
 const identity=m=>m.kind+':'+m.id;
 async function fingerprint(t){
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(t));
  return [...new Uint8Array(hash)].join('.');
 }
 function clear(){localStorage.removeItem('apex.snapshot');owner=null;session=null}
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
  if(result.pending){o.sent=true;o.issue='';save(o)}else remove(o);
  return result;
 }
 async function read(t){
  const hash=await fingerprint(t);
  let m;
  try{
   m=await rpc('clock_mobile_sheet',{p_token:t});
   if(!m?.kind)throw Error('No staff data.');
   cacheOnly=false;
  }catch(e){
   if(e.code==='signed_out'){clear();throw e}
   const snap=JSON.parse(localStorage.getItem('apex.snapshot')||'null');
   if(!e.retryable||snap?.hash!==hash||Date.now()-snap.saved>7*864e5)throw e;
   m=snap.data;m.saved=snap.saved;cacheOnly=true;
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
   if(changed)m=await rpc('clock_mobile_sheet',{p_token:t});
   if(t!==tok()||owner!==identity(m))throw Error('Session changed.');
   try{localStorage.setItem('apex.snapshot',JSON.stringify({hash,saved:Date.now(),data:m}))}
   catch{localStorage.removeItem('apex.snapshot');toastMobile('Storage full. Offline schedule unavailable.')}
  }
  notice(m);
  if(list(owner).length)m.confirmed=structuredClone(m);
  for(const o of list(owner))overlay(m,o);
  alerts(m);
  return m;
 }
 async function submit(args){
  if(busy||session!==tok()||identity(ME)!==owner)throw Error('Refresh your shift before punching.');
  busy=true;
  try{
   const data=Object.fromEntries(Object.entries(args).filter(([k])=>k!=='p_token').map(([k,v])=>[k.slice(2),v]));
   const previous=list(owner).at(-1);
   if(previous&&caymanDay(previous.at)===todayYmd()&&previous.data.action===data.action&&previous.data.job===data.job&&previous.data.job_name===data.job_name)throw Error('Already pending. Refresh to see the last action.');
   const o={owner,id:crypto.randomUUID(),at:new Date().toISOString(),data};
   save(o);
   if((!previous||(previous.sent&&caymanDay(previous.at)!==todayYmd()))&&!cacheOnly&&navigator.onLine){
    try{return await transmit(o,false)}
    catch(e){
     if(e.code==='signed_out')throw e;
     if(!e.retryable&&!e.message.startsWith('No receipt')){remove(o);throw e}
    }
   }
   return {at:o.at,pending:true,local:true};
  }finally{busy=false}
 }
 function toastMobile(msg){$('deviceNote').textContent=msg}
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
  $('staffAlerts').textContent=lines.join(' · ');
 }
 function init(){
  if('serviceWorker' in navigator)navigator.serviceWorker.register('/sw.js').catch(()=>toastMobile('Offline installation unavailable.'));
  window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();install=e});
  $('addApp').onclick=async()=>{
   if(install){await install.prompt();install=null}
   else toastMobile('On iPhone use Safari → Share → Add to Home Screen. On Android use Chrome → Install app.');
   navigator.storage?.persist?.().catch(()=>{});
  };
  const retry=()=>{if(!busy&&ME&&session===tok()&&!document.hidden&&(cacheOnly||list(owner).some(o=>!o.sent)))loadMe()};
  window.addEventListener('online',retry);
  setInterval(()=>{if(navigator.onLine)retry()},60000);
  window.addEventListener('storage',e=>{if(e.key===TOK_KEY)location.reload()});
 }
 return {init,read,submit,clear};
})();
