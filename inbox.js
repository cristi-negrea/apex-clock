(()=>{
 const area=$('t-now');
 area.insertAdjacentHTML('afterbegin','<details class="noprint"><summary>In-app alerts</summary>On this browser · labour budget <select id="budgetAlert"><option value="0">Off</option><option>75</option><option>90</option><option>100</option></select>% <label><input id="officeRequests" type="checkbox"> Correction requests</label></details><div role="status" id="officeAlerts"></div>');
 const level=$('budgetAlert'),requests=$('officeRequests');
 level.value=localStorage.apexBudget||'0';requests.checked=localStorage.apexRequests==='1';
 let seq=0;
 async function check(){
  const id=++seq,items=[];
  if(requests.checked){
   const open=(D.events||[]).filter(e=>e.action==='request'&&!e.resolved);
   if(open.length)items.push(open.length+' open requests in this period · review in Timesheets');
  }
  if(+level.value){
   try{
    const hours=await allJobHours(false);
    for(const rec of D.jobs){
     const j=hours.get(rec.id),e=estOf(rec);if(!j||!e)continue;
     const use=Math.max(e.labour_hrs?j.hours/e.labour_hrs:0,e.labour?actualLabour(j,jobRate(rec))/e.labour:0)*100;
     if(use>=+level.value)items.push(rec.name+' · '+use.toFixed(1)+'% of labour budget used');
    }
   }catch{items.push('Budget check unavailable')}
  }
  if(id===seq)$('officeAlerts').textContent=items.join(' • ');
 }
 level.onchange=requests.onchange=()=>{
  localStorage.apexBudget=level.value;localStorage.apexRequests=requests.checked?'1':'0';check();
 };
 document.addEventListener('clockRefresh',check);
})();
