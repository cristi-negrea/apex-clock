const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const ctx=vm.createContext({console,Date,Intl,Map,Set});
vm.runInContext(fs.readFileSync('common.js','utf8')+'\n'+fs.readFileSync('report.js','utf8')+'\n'+fs.readFileSync('productivity.js','utf8')+'\nthis.fy=FYProductivity;',ctx);
const {fy}=ctx;
const r=(person,site,day,reg,ot=0,dbl=0,company='Apex Group')=>({person,site,day,reg,ot,double:dbl,company,codes:fy.refs(site),ap:fy.refs(site,'AP'),break_min:60,start:day+'T07:00:00-05:00',end:day+'T16:00:00-05:00'});
const packet={source:{orders:{'SG-11137':{status:'invoiced',name:'Demo',day:'2026-11-04',value:7647},'SG-7':{status:'void',value:100}},
 invoices:{a:{codes:['SG-11137'],value:7647,lines:[]}},
 materials:{one:{codes:['SG-11137'],cost:2369.84,status:'matched'}},
 projects:{'AP-1':['SG-11137'],'AP-2':['SG-11137','SG-3']},
 hours:{a:r('Lead','SG-11137','2026-11-05',8,2,1),b:r('LEAD','AP-1','2026-11-06',8),c:r('Lead','SG-11137','2026-11-07',8),d:r('Other','AP-2','2026-11-05',4),e:r('Lead','SG-11137','2026-11-08',8,0,0,'G-Tech'),f:r('Lead','SG-11137','2026-11-09',8,0,0,'No Schedule'),g:{...r('Lead','SG-11137','2026-11-10',3),conflict:true}}},mappings:[],rates:[]};
const live={techs:[{id:1,name:'Lead'}],subs:[],jobs:[{id:2,name:'Demo',zoho_number:'SG-11137'}],tech_time:[{id:1,tech_id:1,job_id:2,job:'Demo',job_so:'SG-11137',start_at:'2026-11-07T07:00:00-05:00',end_at:'2026-11-07T16:00:00-05:00',break_min:60}],punches:[],shifts:[]};
let calc=()=>fy.model(packet,live,{ot_day:8,ot_week:40},'2026-12-19'), m=calc(), j=()=>m.jobs.find(j=>j.key==='SG-11137');
assert.equal(j().material,2369.84);assert.equal(j().revenue,7647);assert.equal(j().historical,19);assert.equal(j().live,8);assert.equal(j().missing,27);assert.equal(m.held.length,4);assert.equal(m.jobs.find(j=>j.key==='unallocated').historical,4);assert.equal(m.jobs.some(j=>j.key==='SG-7'),false);
packet.rates=[{person:'tech:1',effective:'2026-04-01',rate:10,ot:1.5,double_ot:2},{person:'tech:1',effective:'2026-11-06',rate:20,ot:1.5,double_ot:2}];m=calc();
assert.equal(j().cost,130+160+160);assert.equal(j().missing,0);
packet.mappings=[{kind:'site',source_key:'ap-2',target:'SG-11137'},{kind:'entry',source_key:'f',target:'SG-11137'}];m=calc();assert.equal(j().historical,31);assert.equal(j().missing,4);assert.equal(m.held.length,3);
assert.equal(j().rows.find(r=>r.day==='2026-11-05'&&r.person==='Lead').break_min,60);
console.log('FY allocation, AP ambiguity, exact material cost, live precedence, missing rates and effective rates passed');
live.techs[0].rate=14;
packet.mappings=[];
packet.rates=[];
packet.source.orders['SG-2']={name:'Other',status:'confirmed',value:50};
packet.source.hours.extra=r('Lead','SG-2','2026-11-11',2);
m=calc();assert.equal(j().cost,29*14);
packet.budgets={'SG-11137':{overrides:{'rate:tech:1':32.5}}};
m=calc();assert.equal(j().cost,29*32.5);
assert.equal(m.jobs.find(x=>x.key==='SG-2').cost,28);
assert.equal(live.techs[0].rate,14);
const projectPacket={source:{orders:{'SG-45':{project:'AP-42-Unit 2-Example Court-APX159',status:'invoiced'}},hours:{item:r('Lead','Unit 2-Example Court-APX159','2026-06-05',8,1)}}};
const projectKey=()=>fy.model(projectPacket,live,{}).allocations[0].key;
assert.equal(projectKey(),'SG-45');
projectPacket.source.hours.item.site='Unit 3-Example Court-APX159';
assert.equal(projectKey(),'unallocated');
projectPacket.source.hours.item.site='Unit 2-Example Court-APX159';
projectPacket.source.orders['SG-46']={ref:'Additional work APX159'};
assert.equal(projectKey(),'unallocated');
projectPacket.mappings=[{kind:'entry',source_key:'item',target:'SG-46'}];
assert.equal(projectKey(),'SG-46');
const earlier={...r('Lead','SG-45','2026-03-31',8,2),priorJob:'SG-45'};
projectPacket.source.hours.prior=earlier;
projectPacket.source.hours.other={...r('Lead','Other','2025-10-01',7),priorJob:'SG-999999'};
projectPacket.source.hours.separate={...r('Lead','SG-45','2025-10-02',7,0,0,'G-Tech'),priorJob:'SG-45'};
const priorModel=fy.model(projectPacket,{...live,tech_time:[]},{});
const carry=priorModel.jobs.find(x=>x.key==='SG-45');
assert.equal(carry.prior,10);
assert.equal(carry.priorCost,154);
assert.equal(carry.rows[0].break_min,60);
assert.equal(priorModel.people.find(x=>x.key==='tech:1').reg,8);
assert.equal(priorModel.allocations.length,1);
// Zoho materials from the live sync count when the sold-items cost report does not have them yet (no double count).
{
 const p={source:{orders:{'SG-9':{status:'confirmed',name:'Stock job',value:100}},materials:{sold:{codes:['SG-9'],cost:50,status:'matched',product:'sold'}},hours:{}}};
 const l={techs:[],subs:[],tech_time:[],open_tech_time:[],punches:[],jobs:[{id:9,name:'Stock job',zoho_number:'SG-9',stock_items:[{id:'sold',qty:0,value:49},{id:'new',qty:1,value:6414.23}]}]};
 const jm=fy.model(p,l,{},'2026-12-19').jobs.find(x=>x.key==='SG-9');
 assert.equal(jm.material,6464.23);
 console.log('Live Zoho stock adds to report materials without double counting passed');
}
