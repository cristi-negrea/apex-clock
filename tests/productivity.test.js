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
{const {costSheetStale:stale}=require('../report.js'),base={A1:'Landed KYD',B1:5,A2:'Bucking/screws etc',A3:'Labour',B3:1,D3:2,A4:'PROJECT TOTAL',B4:9};
assert.equal(stale({cells:base}),false);
assert.equal(stale({cells:{...base,B1:undefined},stale:['B1']}),true);
assert.equal(stale({cells:{...base,D3:undefined}}),true);
assert.equal(stale({cells:base,stale:['B2']}),true);
console.log('Cost sheet tabs with a blank Bucking cell stay selectable; unsaved formulas are still flagged');}
vm.runInContext(fs.readFileSync('daily-import.js','utf8'),ctx);
{
 const cells={},num=Date.parse('2026-11-07T00:00:00Z')/86400000+25569;
 ['First Name','Last Name','Date','Start Time','End Time','Unpaid Breaks','Regular','OT','Double OT','Job Site'].forEach((v,i)=>cells[String.fromCharCode(65+i)+'1']=v);
 Object.assign(cells,{A2:'Alex',B2:'Example',C2:num,D2:num+7/24,E2:num+17/24,F2:60,G2:8,H2:1,I2:0,J2:'SG-999'});
 const parse=()=>ctx.dailyRows([{name:'Apex Group',cells}],'2026-11-08');
 const data={...live,techs:[{name:'Alex Example',id:1}],jobs:[{id:9,zoho_number:'SG-999',active:true,name:'Active'}]};
 const run=(hours={},l={...data,tech_time:[]})=>ctx.reconcileDaily(parse(),{...packet,source:{...packet.source,hours}},l,{},'2026-11-08');
 assert.equal(run().totals.get('SG-999'),9);
 assert.equal(run({old:parse().entries[0]}).duplicates,1);
 assert.equal(run({},data).ready.length,0);
 cells.F2=0;
 assert.equal(parse().issues.length,1);
 console.log('Daily import preserves breaks and OT, skips repeat rows and holds Clock conflicts');
}
{
 const item={id:'item',sku:'SG-11094 1131345',qty:1,value:5000.29,src:'valuation'};
 const job={id:101,zoho_number:'SG-11094',active:true,stock_items:[item],stock_value:5000.29};
 const stock=(changes={},others=[])=>fy.model({source:{orders:{'SG-11094':{status:'confirmed'}}},mappings:[],rates:[]},{...live,jobs:[{...job,...changes},...others],tech_time:[]},{},'2026-12-19').jobs[0].stock;
 assert.equal(stock().value,5000.29);
 assert.equal(stock().verified,true);
 assert.equal(stock({active:false}),null);
 assert.equal(stock({stock_value:5000}).verified,false);
 for(const patch of [{sku:'SG-110940'},{name:'SG-12345'},{qty:0},{src:'bills'}])assert.equal(stock({stock_items:[{...item,...patch}]}).verified,false);
 assert.equal(stock({},[{...job,id:102,zoho_number:'SG-5'}]).verified,false);
 assert.equal(stock({stock_items:[item,{...item,id:'two',value:100,src:'landed'}],stock_value:5100.29}).verified,true);
 console.log('Stock matches, quantities, totals, ambiguous references and duplicate protection passed');
}

{
 const {parseCostSheet}=require('../report.js');
 const cells={A16:'Final Material Cost',B16:8000,A22:'Landed KYD',B22:9500,A27:'Labour',B27:1800,A28:'Flights & Hotel',B28:1000,A29:'Total Install',B29:2800,A31:'PROJECT TOTAL',B31:17500};
 const parse=(changes={},stale=[])=>parseCostSheet([{name:'Sheet1',cells:{...cells,...changes},stale}])[0];
 const estimate=parse();
 assert.equal(estimate.used,true);
 assert.equal(estimate.labour_hrs,40);
 assert.equal(estimate.extras_total,1000);
 assert.equal(estimate.total,17500);
 assert.equal(parse({D27:36}).labour_hrs,36);
 assert.equal(parse({},['D27']).used,false);
 assert.equal(parse({B28:undefined},['B28']).used,false);
 assert.equal(parse({B22:undefined},['B22']).used,false);
}
