const assert=require('node:assert/strict'),crypto=require('node:crypto');
const {wiwTimesheetRows,wiwKeyText}=require('../report.js');
// 18 Dec 2026 = Excel serial 46374; 06:29:59 and 16:41
const day=46374,t=(h,m,s=0)=>day+(h*3600+m*60+s)/86400;
const head={A1:'First Name',B1:'Last Name',C1:'Date',D1:'Start Time',E1:'End Time',F1:'Job Site',G1:'Regular',H1:'OT',I1:'Double OT',J1:'Unpaid Breaks'};
const row=(n,f,l,st,en,site,reg,ot)=>({['A'+n]:f,['B'+n]:l,['C'+n]:day,['D'+n]:st,['E'+n]:en,['F'+n]:site,['G'+n]:reg,['H'+n]:ot,['I'+n]:0,['J'+n]:60});
const sheets=[{name:'Apex Group',cells:{...head,...row(2,'Marcel','May',t(6,29,59),t(16,41),'SG-11047- Booker Residence-Tranel Group-APX1179',8,1.2),
  ...row(3,'Marcel','May',t(6,29,59),t(16,41),'SG-11047- Booker Residence-Tranel Group-APX1179',8,1.2),
  ...row(4,'Sam','Shaw',t(7,0),t(12,0),'SG-1 / SG-2 AP-5',5,0),...row(5,'Sam','Shaw',t(11,0),t(15,0),'Shop',4,0)}},
 {name:'Summary',cells:{A1:'Total',B1:5}},{name:'Other Co',cells:{...head,...row(2,'X','Y',t(7,0),t(8,0),'SG-9',1,0)}}];
const {rows,skipped}=wiwTimesheetRows(sheets);
assert.deepEqual(skipped,['Other Co']);
assert.equal(rows.length,3,'duplicate row dropped');
const m=rows[0];
assert.equal(m.person,'Marcel May');assert.equal(m.day,'2026-12-18');assert.equal(m.start,'2026-12-18T06:29:59-05:00');assert.equal(m.end,'2026-12-18T16:41:00-05:00');
assert.deepEqual(m.codes,['SG-11047']);assert.equal(m.conflict,false);assert.equal(m.break_min,60);
// same key as the Python import already in the database
assert.equal(crypto.createHash('sha256').update(wiwKeyText(m)).digest('hex'),'42485df1e05d6c8fcf10ffd0416ff86f44aa7fb207a03c8a51c78e250ba885e2');
assert.deepEqual(rows[1].codes,['SG-1','SG-2']);assert.deepEqual(rows[1].ap,['AP-5']);
assert.equal(rows[1].conflict,true);assert.equal(rows[2].conflict,true,'overlapping entries flagged');
assert.equal(wiwKeyText({person:'José',day:'d',start:null,end:null,site:'s',company:'c'}),'["Jos\\u00e9", "d", null, null, "s", "c"]');
console.log('When I Work timesheet import: rows, duplicates, overlaps, SG/AP codes and Python-compatible keys passed');
