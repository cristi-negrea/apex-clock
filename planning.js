// Scheduling requests and confirmations. Staff can only see their own requests.
const shiftTime=d=>fmtDate(d)+' '+fmtTime(d);
function shiftActions(s){
 const link=s.site?`<br><a target="_blank" rel="noopener noreferrer" href="https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(s.site)}">Directions · ${esc(s.site)}</a>`:'';
 return link+(s.confirmed?' <b>✓ Confirmed</b>':s.published?` <button class="link" data-confirmshift="${s.id}" data-revision="${s.revision}">Confirm shift</button>`:'');
}
function switchSelection(){
 return {p_seen:ME.crew.map(c=>c.id),p_entry:ME.entries.find(e=>!e.end_at)?.id,
 p_follow:[...document.querySelectorAll('#moveCrew input:checked')].map(i=>+i.value)};
}
async function staffPlan(action='list',item={}){
 const token=tok();
 try{
  const result=await rpc('clock_staff_plan',{p_token:token,p_action:action,p_item:item});
  if(tok()!==token)return;
  $('myPlan').innerHTML=(result.items||[]).map(r=>`<p>${esc(r.category)} · ${esc(r.status)}<br>${shiftTime(r.starts)} – ${shiftTime(r.ends)}
  ${r.status==='pending'?`<button class="link" data-cancelplan="${r.id}">Withdraw</button>`:''}</p>`).join('');
  $('planMessage').textContent=action==='request'?'Sent for office review.':'';
  if(action==='confirm')await loadMe();
 }catch(e){$('planMessage').textContent=e.message}
}
function setupPlan(){
 $('sched-list').insertAdjacentHTML('beforebegin',`<div role="status" id="planMessage"></div>
 <details class="card" id="availability"><summary>Availability & time off</summary><div id="myPlan"></div>
 <form id="planForm"><label>Request<select id="planKind"><option>time off</option><option>unavailable</option><option>available</option></select></label>
 <label>From · Cayman<input type="datetime-local" id="planFrom" required></label>
 <label>Until · Cayman<input type="datetime-local" id="planTo" required></label>
 <label>Note<input type="text" maxlength="500" id="planNote"></label>
 <button class="big">Request review</button></form></details>
 <style>#planForm :is(input,select){display:block;width:100%;padding:9px;margin:6px 0 12px;border:1px solid #ccd7e0;border-radius:8px;font-size:16px;background:white;color:#163750}#availability summary{cursor:pointer}#moveCrew label{display:block;padding:7px}</style>`);
 $('availability').ontoggle=()=>{if($('availability').open)staffPlan()};
 $('planForm').onsubmit=e=>{
  e.preventDefault();
  if($('planTo').value<=$('planFrom').value){$('planMessage').textContent='End must be after start.';return}
  staffPlan('request',{category:$('planKind').value,starts:$('planFrom').value+':00'+TZ_OFFSET,ends:$('planTo').value+':00'+TZ_OFFSET,note:$('planNote').value});
 };
 $('v-sched').addEventListener('click',e=>{
  const a=e.target.dataset;
  if(a.confirmshift)staffPlan('confirm',{id:+a.confirmshift,revision:+a.revision});
  if(a.cancelplan)staffPlan('cancel',{id:+a.cancelplan});
 });
}
