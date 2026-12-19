const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const ctx=vm.createContext({console,Date,Intl,Map,Set});
vm.runInContext(fs.readFileSync('common.js','utf8')+'\n'+fs.readFileSync('report.js','utf8')+'\n'+fs.readFileSync('productivity.js','utf8')+'\nthis.fy=FYProductivity;this.importedSegs=importedSegs;this.addImportedHours=addImportedHours;this.jobCosting=jobCosting;',ctx);
const {fy}=ctx;
const r=(person,site,day,reg,ot=0,extra={})=>({person,site,day,reg,ot,double:0,company:'Apex Group',codes:fy.refs(site),ap:[],break_min:60,start:day+'T07:00:00-05:00',end:day+'T16:00:00-05:00',...extra});
const packet={source:{orders:{'SG-1':{status:'confirmed',name:'Alpha',day:'2026-05-01',value:1000},'SG-2':{status:'confirmed',name:'Beta',day:'2026-05-01',value:500}},
 hours:{a:r('Lead','SG-1 site','2026-11-05',8,1),b:r('Lead','SG-1','2026-11-07',8),c:r('Zed','SG-2','2026-11-06',5),g:r('Lead','SG-2','2026-11-10',8,0,{company:'G-Tech'}),
  u:r('Zed','Somewhere','2026-11-11',6),p:r('Zed','old','2026-02-01',4,0,{priorJob:'SG-2'})}},mappings:[],rates:[]};
const live={techs:[{id:1,name:'Lead'}],subs:[],jobs:[{id:9,name:"Will's house",zoho_number:'SG-1'}],
 tech_time:[{id:1,tech_id:1,job_id:9,job:"Will's house",job_so:'SG-1',start_at:'2026-11-07T07:00:00-05:00',end_at:'2026-11-07T16:00:00-05:00',break_min:60}],punches:[],shifts:[]};
const lab={ot_week:45,tech_reg:20,sub_reg:18};
const segs=ctx.importedSegs(fy.model(packet,live,lab,'2026-12-19'));
const opts=(from,to)=>({from,to,labour:lab,soOf:row=>row.so||(row.job_id===9?'SG-1':null),jobFor:(so,n)=>({job_id:null,job:so+' · '+n})});
let list=ctx.addImportedHours(ctx.jobCosting(live,{from:'2024-01-01',to:'2026-12-19'},lab,{tech:()=>'Lead',sub:()=>'Sub'}),segs,opts('2024-01-01','2026-12-19'));
const one=list.find(j=>j.job_id===9),two=list.find(j=>j.so==='SG-2');
// live day 7 Nov wins over the When I Work entry for the same person and day
assert.equal(one.hours,17);assert.equal(one.wiw,9);assert.equal(one.ot,1);assert.equal(one.people.size,1);assert.equal(one.days.size,2);
// pre-FY reviewed hours count; G-Tech and unlinked sites stay out
assert.equal(two.hours,9);assert.equal(two.job,'SG-2 · Beta');assert.equal(two.first,'2026-02-01');
assert.equal(list.length,2);
// period filter
list=ctx.addImportedHours(ctx.jobCosting(live,{from:'2026-11-06',to:'2026-11-30'},lab,{tech:()=>'Lead',sub:()=>'Sub'}),segs,opts('2026-11-06','2026-11-30'));
assert.equal(list.find(j=>j.job_id===9).wiw,0);assert.equal(list.find(j=>j.so==='SG-2').hours,5);
console.log('Jobs tab: When I Work hours merged by sales order, live days win, period filter passed');
