// Per-job productivity report: one data model, rendered as a styled Excel workbook or a PDF.
// No libraries: the workbook is written as OOXML and the PDF uses the built-in Helvetica fonts.
const JobReport=(()=>{
 const NAVY='0F2A44',BLUE='3090C7',SKY='52C2FF',GREEN='137452',RED='AD4527',MUTED='627385',LINE='E2E7EE',SOFT='F3F5F8',PALE='EAF3FA';
 const cents=n=>Math.round(Number(n)*100);
 const money=(...v)=>v.reduce((n,x)=>n+cents(x||0),0)/100;
 const sources={prior:'Before FY',historical:'When I Work',live:'Apex Clock'};
 const longDay=d=>{if(!/^\d{4}-\d{2}-\d{2}/.test(d||''))return d||'';const [y,m,x]=d.slice(0,10).split('-');return +x+' '+['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][m-1]+' '+y};
 const fmtN=(n,dp=2)=>n==null||!Number.isFinite(+n)?'—':Number(n).toLocaleString('en-US',{minimumFractionDigits:dp,maximumFractionDigits:dp});
 const fmtCash=n=>n==null||!Number.isFinite(+n)?'—':(n<0?'-$':'$')+fmtN(Math.abs(n));
 const fmtPct=n=>n==null||!Number.isFinite(+n)?'—':(100*n).toFixed(1)+'%';
 const show=(v,f)=>f==='money'?fmtCash(v):f==='pct'?fmtPct(v):fmtN(v);
 const fileName=(r,ext)=>(r.key+' '+r.name).replace(/[\\/:*?"<>|\x00-\x1f]+/g,' ').replace(/\s+/g,' ').trim().slice(0,80)+' - Productivity Report '+r.day+'.'+ext;

 // x is the Productivity job row (metrics()); model is the FY model for names, materials and invoices.
 function build(x,model,now=new Date()){
  const j=x.j,o=j.order||{},est=x.est;
  const day=now.toLocaleDateString('en-CA',{timeZone:'America/Cayman'});
  const time=now.toLocaleTimeString('en-US',{timeZone:'America/Cayman',hour:'numeric',minute:'2-digit'});
  const comparison=[],row=(label,sheet,actual,format='money',lower=true,extra={})=>{
   const diff=sheet==null||actual==null?null:format==='money'?(cents(actual)-cents(sheet))/100:actual-sheet;
   comparison.push({label,sheet,actual,diff,format,tone:!diff?'':(diff>0)===lower?'bad':'good',...extra});
  };
  row('Hours worked',x.budget??null,x.hours,'hours');
  row('Labour cost',est?.labour??null,x.labour);
  row(x.usesStock?'Landed materials (Zoho stock)':'Landed materials',est?.landed??null,x.material);
  row('Consumables',est?.bucking??null,x.consumables);
  const extras=(x.sheet?.sheets||[]).filter(s=>s.used).flatMap(s=>s.extras||[]);
  row('Other direct costs',est?.extras||null,x.other,'money',true,{note:extras.map(l=>l.label+' '+fmtCash(l.amount)).join(' · ')});
  row('Sales order value'+(x.manual.value?' (manual)':''),est?.total??null,x.value,'money',false);
  row('Invoiced this FY'+(x.manual.revenue?' (manual)':''),null,x.revenue);
  if(j.prior){
   row('FY costs only',null,x.fyTotal);
   row('FY invoices less all recorded job costs',null,!x.usesStock&&x.total!=null&&x.revenue!=null?(cents(x.revenue)-cents(x.total))/100:null);
  }
  const estProfit=est?.total!=null&&x.estimated!=null?(cents(est.total)-cents(x.estimated))/100:null;
  row('FY profit on recorded costs',estProfit,x.profit,'money',false,{strong:true});
  const margin=x.profit!=null&&x.revenue?x.profit/x.revenue:null;
  row('FY margin',estProfit!=null&&est.total?estProfit/est.total:null,margin,'pct',false);
  const delta=x.estimated==null||x.total==null?null:(cents(x.total)-cents(x.estimated))/100;
  const verdict=delta==null?(x.estimated==null?'Cost sheet needed':'Costs incomplete'):delta===0?'On budget':fmtCash(Math.abs(delta))+(delta<0?' under budget':' over budget')+(x.estimated>0?' ('+(Math.abs(delta)*100/x.estimated).toFixed(1)+'%)':'');
  const names=new Map(model.people.map(p=>[p.key,p.name]));
  const labour=[...j.people].map(([p,hours])=>{
   const rows=j.rows.filter(r=>r.p===p),sum=k=>rows.reduce((n,r)=>n+Number(r[k]||0),0),rates=[...new Set(rows.map(r=>r.rate))];
   return {name:names.get(p)||rows[0]?.person||p,reg:sum('reg'),ot:sum('ot'),double:sum('double'),hours,rate:rates.length===1?rates[0]:null,varies:rates.length>1,cost:rows.some(r=>r.cost==null)?null:money(...rows.map(r=>r.cost))};
  }).sort((a,b)=>b.hours-a.hours||a.name.localeCompare(b.name));
  const entries=[...j.rows].sort((a,b)=>a.day.localeCompare(b.day)||String(a.person).localeCompare(String(b.person))).map(r=>({day:r.day,person:r.person,source:sources[r.source]||r.source,site:r.site||'',reg:+r.reg||0,ot:+r.ot||0,double:+r.double||0,hours:+r.reg + +r.ot + +(r.double||0),rate:r.rate,cost:r.cost}));
  const notes=[];
  if(j.prior)notes.push(fmtN(j.prior)+' hours were worked before 1 April 2026. Job costs include that labour'+(j.priorMissing?' (rates still needed)':' ('+fmtCash(j.priorCost)+')')+'; FY profit excludes it. Materials and invoices cover this FY only.');
  else if(o.carry)notes.push('Carryover job: only hours and costs from this FY are available. The sales order and cost sheet cover the full job.');
  if(j.missing)notes.push(fmtN(j.missing)+' hours have no hourly rate, so labour cost is incomplete.');
  if(x.usesStock)notes.push('Zoho stock on hand is provisional. Included in job cost only. FY profit waits for recorded costs.');
  if(x.material==null)notes.push('Material cost is incomplete.');else if(x.override!=null)notes.push('A manually entered material cost is used.');
  if(j.matIssues)notes.push('Some material items still need review.');
  if(!x.hours)notes.push('No hours are allocated to this job yet.');
  for(const k of ['value','revenue'])if(x.manual[k])notes.push((k==='value'?'Sales order value':'FY invoiced amount')+' entered manually: '+x.manual[k].note);
  if(est&&x.value!=null&&cents(est.total)!==cents(x.value))notes.push('The sales order differs from the cost sheet by '+fmtCash(x.value-est.total)+'.');
  const budgetUsed=x.budget?x.hours/x.budget:null,productivity=x.budget&&x.hours&&x.progress!=null?x.budget*x.progress/100/x.hours:null;
  return {
   key:x.key,name:x.name,day,generated:longDay(day)+', '+time,
   subtitle:(o.items?.length?o.items:[o.title||j.liveJob?.name||o.ref]).filter(Boolean).join(' · '),
   info:[['Sales order',x.key],['Order date',longDay(o.day)],['Customer',x.name],['Status',String(o.status||'').replaceAll('_',' ')+(o.carry?' · Carryover':'')],['Project / site',o.project||o.address||''],['Reference',o.ref||''],['Sales rep',o.rep||''],['Cost sheet',x.sheet?.file||'Not uploaded'],['Period','FY 2026/27 to date'+(j.prior?' + earlier hours':'')],['Currency','KYD']].filter(([,v])=>v),
   kpis:[
    {label:'Hours worked',value:x.hours,format:'hours'},
    {label:'Budget hours',value:x.budget??null,format:'hours'},
    {label:'Budget used',value:budgetUsed,format:'pct',tone:budgetUsed>1?'bad':''},
    {label:'Work complete',value:x.progress!=null?x.progress/100:null,format:'pct'},
    {label:'Productivity',value:productivity,format:'pct',tone:productivity==null?'':productivity>=1?'good':'bad'},
    {label:'FY profit',value:x.profit,format:'money',tone:x.profit==null?'':x.profit<0?'bad':'good'}],
   comparison,
   summary:{estimate:x.estimated,actual:x.total,delta,verdict,tone:delta==null||delta===0?'':delta<0?'good':'bad'},
   hours:{prior:j.prior,historical:j.historical,live:j.live},
   notes,labour,entries,
   materials:x.usesStock?j.stock.items.map(i=>({sku:i.sku,name:i.name+' (qty '+i.qty+')',status:'Zoho stock',cost:+i.value})):Object.values(model.source.materials||{}).filter(v=>v.codes?.includes(x.key)).map(v=>({sku:v.sku||'',name:v.name||'',status:v.status||'',cost:v.cost==null?null:+v.cost})),
   invoices:Object.values(model.source.invoices||{}).filter(v=>v.codes?.includes(x.key)).map(v=>({number:v.number||'',day:v.day||'',status:v.status||'',value:v.value==null?null:+v.value}))
  };
 }

 // ---------- Excel ----------
 function xlsx(r){
  const xml=s=>String(s??'').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
  const fonts=[],fills=['<fill><patternFill patternType="none"/></fill>','<fill><patternFill patternType="gray125"/></fill>'],borders=['<border><left/><right/><top/><bottom/><diagonal/></border>'],xfs=[];
  const idx=(list,v)=>{let i=list.indexOf(v);if(i<0){list.push(v);i=list.length-1}return i};
  const fmts={money:164,hours:165,pct:166,date:167,int:1};
  const font=({b,i,sz=10,color='1F2933'}={})=>idx(fonts,'<font>'+(b?'<b/>':'')+(i?'<i/>':'')+'<sz val="'+sz+'"/><color rgb="FF'+color+'"/><name val="Arial"/><family val="2"/></font>');
  font();xfs.push('<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>');
  const style=new Map();
  // s: {b,i,sz,color,fill,format,align,wrap,top,bottom,valign}
  const sx=(s={})=>{
   const k=JSON.stringify(s);if(style.has(k))return style.get(k);
   const f=font(s),fill=s.fill?idx(fills,'<fill><patternFill patternType="solid"><fgColor rgb="FF'+s.fill+'"/><bgColor indexed="64"/></patternFill></fill>'):0;
   const line=(side,c)=>c?'<'+side+' style="'+(c[1]||'thin')+'"><color rgb="FF'+c[0]+'"/></'+side+'>':'<'+side+'/>';
   const border=s.top||s.bottom?idx(borders,'<border><left/><right/>'+line('top',s.top)+line('bottom',s.bottom)+'<diagonal/></border>'):0;
   const nf=fmts[s.format]||0;
   xfs.push('<xf numFmtId="'+nf+'" fontId="'+f+'" fillId="'+fill+'" borderId="'+border+'" xfId="0"'+(nf?' applyNumberFormat="1"':'')+' applyFont="1"'+(fill?' applyFill="1"':'')+(border?' applyBorder="1"':'')+' applyAlignment="1"><alignment vertical="'+(s.valign||'center')+'"'+(s.align?' horizontal="'+s.align+'"':'')+(s.wrap?' wrapText="1"':'')+(s.indent?' indent="'+s.indent+'"':'')+'/></xf>');
   style.set(k,xfs.length-1);return xfs.length-1;
  };
  const col=n=>{let s='';for(n++;n;n=Math.floor((n-1)/26))s=String.fromCharCode(65+(n-1)%26)+s;return s};
  const serial=d=>/^\d{4}-\d{2}-\d{2}$/.test(d||'')?(Date.UTC(+d.slice(0,4),+d.slice(5,7)-1,+d.slice(8,10))-Date.UTC(1899,11,30))/864e5:null;
  const tone=t=>t==='good'?GREEN:t==='bad'?RED:undefined;
  const fmtOf=f=>f==='hours'?'hours':f==='pct'?'pct':'money';
  const sheets=[];
  function sheet(name,widths,opts={}){
   const s={name,widths,rows:[],merges:[],heights:{},...opts};sheets.push(s);
   s.put=(cells,height)=>{s.rows.push(cells);if(height)s.heights[s.rows.length]=height;return s.rows.length};
   return s;
  }
  // Cells: plain value or {v, f (formula), s (style)}
  function cellXml(v,ri,ci){
   const ref=col(ci)+ri;
   if(v==null||v==='')return '';
   const c=typeof v==='object'?v:{v},st=c.s?' s="'+sx(c.s)+'"':'';
   if(c.f)return '<c r="'+ref+'"'+st+'><f>'+xml(c.f)+'</f>'+(Number.isFinite(c.v)?'<v>'+c.v+'</v>':'')+'</c>';
   if(c.v==null||c.v==='')return st?'<c r="'+ref+'"'+st+'/>':'';
   if(typeof c.v==='number'&&Number.isFinite(c.v))return '<c r="'+ref+'"'+st+'><v>'+c.v+'</v></c>';
   return '<c r="'+ref+'"'+st+' t="inlineStr"><is><t xml:space="preserve">'+xml(c.v)+'</t></is></c>';
  }
  const banner=(s,span,title)=>{
   const w=span-1;
   s.put([{v:'APEX GROUP',s:{b:true,sz:16,color:'FFFFFF',fill:NAVY}},...Array(w).fill({v:'',s:{fill:NAVY}})],30);
   s.put([{v:title.toUpperCase(),s:{b:true,sz:9,color:SKY,fill:NAVY}},...Array(w).fill({v:'',s:{fill:NAVY}})],18);
   s.put([{v:r.key+'  ·  '+r.name,s:{b:true,sz:13,color:NAVY}}],24);
   s.put([{v:'Generated '+r.generated+' (Cayman time)  ·  KYD',s:{i:true,sz:9,color:MUTED}}]);
   s.merges.push('A1:'+col(w)+'1','A2:'+col(w)+'2','A3:'+col(w)+'3','A4:'+col(w)+'4');
   s.put([]);
  };
  const head=(s,labels,aligns)=>s.put(labels.map((l,i)=>({v:l,s:{b:true,sz:9,color:'FFFFFF',fill:NAVY,align:aligns[i]||'left',wrap:true}})),22);
  const section=(s,title,span)=>{s.put([]);s.put([{v:title,s:{b:true,sz:11,color:NAVY,bottom:[BLUE,'medium']}},...Array(span-1).fill({v:'',s:{bottom:[BLUE,'medium']}})],20)};

  // Summary
  const sum=sheet('Summary',[34,18,18,18,3,16,30],{grid:false});
  banner(sum,7,'Job productivity report');
  for(let i=0;i<r.info.length;i+=2){
   const a=r.info[i],b=r.info[i+1],n=sum.rows.length+1;
   sum.put([{v:a[0],s:{b:true,sz:9,color:MUTED,fill:SOFT}},{v:a[1],s:{sz:10,fill:SOFT}},{v:'',s:{fill:SOFT}},{v:'',s:{fill:SOFT}},'',...(b?[{v:b[0],s:{b:true,sz:9,color:MUTED,fill:SOFT}},{v:b[1],s:{sz:10,fill:SOFT}}]:[])],18);
   sum.merges.push('B'+n+':D'+n);
  }
  section(sum,'Key figures',7);
  for(let i=0;i<r.kpis.length;i+=2){
   const cells=[];
   for(const k of r.kpis.slice(i,i+2)){
    const v={v:k.value??'—',s:{b:true,sz:12,color:tone(k.tone)||NAVY,format:fmtOf(k.format),align:'right',fill:PALE}};
    cells.push(...(cells.length?['',{v:k.label,s:{sz:9,color:MUTED,fill:PALE}},v]:[{v:k.label,s:{sz:9,color:MUTED,fill:PALE}},v,'','']));
   }
   sum.put(cells,22);
  }
  section(sum,'Cost sheet vs actual',7);
  head(sum,['','Cost sheet','Actual so far','Difference'],['left','right','right','right']);
  for(const c of r.comparison){
   const f=fmtOf(c.format),base={sz:10,format:f,align:'right',bottom:[LINE],b:!!c.strong,fill:c.strong?PALE:undefined};
   sum.put([{v:c.label,s:{sz:10,bottom:[LINE],b:!!c.strong,fill:c.strong?PALE:undefined}},{v:c.sheet??'—',s:base},{v:c.actual??'—',s:base},{v:c.diff==null?'—':c.diff,s:{...base,b:true,color:tone(c.tone)}}],18);
   if(c.note)sum.put([{v:c.note,s:{i:true,sz:8,color:MUTED,indent:1}}]);
  }
  const t=r.summary,tot={b:true,sz:11,fill:SOFT,top:[NAVY,'medium'],align:'right',format:'money'};
  sum.put([{v:'Total job cost',s:{...tot,align:'left'}},{v:t.estimate,s:tot},{v:t.actual,s:tot},{v:t.delta??'—',s:{...tot,color:tone(t.tone)}}],22);
  sum.put([{v:'Against budget: '+t.verdict,s:{b:true,sz:10,color:tone(t.tone)||NAVY}}]);
  if(r.notes.length){
   section(sum,'Notes',7);
   for(const n of r.notes){const i=sum.put([{v:'•  '+n,s:{sz:9,color:'3E4C59',wrap:true,valign:'top'}}],Math.max(16,14*Math.ceil(n.length/105)));sum.merges.push('A'+i+':G'+i)}
  }
  sum.put([]);
  const fi=sum.put([{v:'Labour uses each person\'s dated FY rate, staff rate or job rate, with overtime multipliers. Productivity = budget hours × work complete ÷ hours worked.',s:{i:true,sz:8,color:MUTED,wrap:true}}],26);
  sum.merges.push('A'+fi+':G'+fi);

  // Labour by employee
  const lab=sheet('Labour',[30,12,12,12,12,14,16]);
  banner(lab,7,'Labour by employee');
  head(lab,['Employee','Regular h','Overtime h','Double OT h','Total h','Rate / h','Labour cost'],['left','right','right','right','right','right','right']);
  const l0=lab.rows.length+1;
  for(const p of r.labour){
   const n={sz:10,format:'hours',bottom:[LINE]};
   lab.put([{v:p.name,s:{sz:10,bottom:[LINE]}},{v:p.reg,s:n},{v:p.ot,s:n},{v:p.double,s:n},{v:p.hours,s:{...n,b:true}},{v:p.varies?'Varies':p.rate??'Rate needed',s:{...n,format:'money',align:'right',color:p.rate==null&&!p.varies?RED:undefined}},{v:p.cost??'Rate needed',s:{...n,format:'money',align:'right',color:p.cost==null?RED:undefined}}],18);
  }
  if(r.labour.length){
   const l1=lab.rows.length,T={b:true,sz:10,fill:SOFT,top:[NAVY,'medium'],format:'hours'},s=k=>r.labour.reduce((n,p)=>n+p[k],0);
   lab.put([{v:'Total',s:{...T,format:undefined}},...['reg','ot','double','hours'].map((k,i)=>({f:'SUM('+col(i+1)+l0+':'+col(i+1)+l1+')',v:s(k),s:T})),{v:'',s:T},r.labour.some(p=>p.cost==null)?{v:'Incomplete',s:{...T,format:undefined,align:'right',color:RED}}:{f:'SUM(G'+l0+':G'+l1+')',v:money(...r.labour.map(p=>p.cost)),s:{...T,format:'money'}}],20);
  }else lab.put([{v:'No hours recorded for this job.',s:{i:true,color:MUTED}}]);
  lab.freeze=l0-1;

  // Time entries
  const ent=sheet('Time entries',[13,26,14,40,11,11,11,11,12,14]);
  banner(ent,10,'Time entries');
  head(ent,['Date','Employee','Source','Site / job','Regular h','Overtime h','Double OT h','Total h','Rate / h','Labour cost'],['left','left','left','left','right','right','right','right','right','right']);
  const e0=ent.rows.length+1;
  for(const x of r.entries){
   const n={sz:9,format:'hours',bottom:[LINE]},tx={sz:9,bottom:[LINE]};
   ent.put([{v:serial(x.day)??x.day,s:{...tx,format:'date',align:'left'}},{v:x.person,s:tx},{v:x.source,s:tx},{v:x.site,s:tx},{v:x.reg,s:n},{v:x.ot,s:n},{v:x.double,s:n},{v:x.hours,s:{...n,b:true}},{v:x.rate??'—',s:{...n,format:'money',align:'right'}},{v:x.cost??'—',s:{...n,format:'money',align:'right'}}]);
  }
  if(r.entries.length){
   const e1=ent.rows.length,T={b:true,sz:9,fill:SOFT,top:[NAVY,'medium'],format:'hours'};
   ent.put([{v:'Total · '+r.entries.length+' entries',s:{...T,format:undefined}},{v:'',s:T},{v:'',s:T},{v:'',s:T},...['reg','ot','double','hours'].map((k,i)=>({f:'SUM('+col(i+4)+e0+':'+col(i+4)+e1+')',v:r.entries.reduce((n,x)=>n+x[k],0),s:T})),{v:'',s:T},r.entries.some(x=>x.cost==null)?{v:'Incomplete',s:{...T,format:undefined,align:'right',color:RED}}:{f:'SUM(J'+e0+':J'+e1+')',v:money(...r.entries.map(x=>x.cost)),s:{...T,format:'money'}}],20);
   ent.filter='A'+(e0-1)+':J'+e1;
  }else ent.put([{v:'No time entries.',s:{i:true,color:MUTED}}]);
  ent.freeze=e0-1;

  // Materials & invoices
  const mi=sheet('Materials & invoices',[22,46,16,16]);
  banner(mi,4,'Materials & invoices');
  mi.put([{v:'Materials',s:{b:true,sz:11,color:NAVY}}],20);
  head(mi,['SKU','Description','Status','Reported cost'],['left','left','left','right']);
  const m0=mi.rows.length+1;
  for(const m of r.materials)mi.put([m.sku,m.name,m.status,{v:m.cost,s:{format:'money'}}].map((v,i)=>i<3?{v,s:{sz:9,bottom:[LINE]}}:{...v,s:{...v.s,sz:9,bottom:[LINE]}}));
  if(r.materials.length){const m1=mi.rows.length,T={b:true,sz:9,fill:SOFT,top:[NAVY,'medium']};mi.put([{v:'Total',s:T},{v:'',s:T},{v:'',s:T},{f:'SUM(D'+m0+':D'+m1+')',v:money(...r.materials.map(m=>m.cost)),s:{...T,format:'money'}}])}
  else mi.put([{v:'No material items linked to this sales order.',s:{i:true,sz:9,color:MUTED}}]);
  mi.put([]);
  mi.put([{v:'Invoices this FY',s:{b:true,sz:11,color:NAVY}}],20);
  head(mi,['Invoice','Date','Status','Total'],['left','left','left','right']);
  const i0=mi.rows.length+1;
  for(const v of r.invoices)mi.put([{v:v.number,s:{sz:9,bottom:[LINE]}},{v:serial(v.day)??v.day,s:{sz:9,bottom:[LINE],format:'date',align:'left'}},{v:v.status,s:{sz:9,bottom:[LINE]}},{v:v.value,s:{sz:9,bottom:[LINE],format:'money'}}]);
  if(r.invoices.length){const i1=mi.rows.length,T={b:true,sz:9,fill:SOFT,top:[NAVY,'medium']};mi.put([{v:'Total',s:T},{v:'',s:T},{v:'',s:T},{f:'SUM(D'+i0+':D'+i1+')',v:money(...r.invoices.map(v=>v.value)),s:{...T,format:'money'}}])}
  else mi.put([{v:'No invoices linked to this sales order this FY.',s:{i:true,sz:9,color:MUTED}}]);

  const ns='http://schemas.openxmlformats.org/',rel=ns+'officeDocument/2006/relationships',main=ns+'spreadsheetml/2006/main';
  const sheetXml=s=>{
   const last=s.widths.length-1,rows=s.rows.map((row,i)=>'<row r="'+(i+1)+'"'+(s.heights[i+1]?' ht="'+s.heights[i+1]+'" customHeight="1"':'')+'>'+row.map((v,c)=>cellXml(v,i+1,c)).join('')+'</row>').join('');
   return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="'+main+'" xmlns:r="'+rel+'"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:'+col(last)+s.rows.length+'"/>'+
    '<sheetViews><sheetView workbookViewId="0"'+(s.grid===false?' showGridLines="0"':'')+(s===sheets[0]?' tabSelected="1"':'')+'>'+(s.freeze?'<pane ySplit="'+s.freeze+'" topLeftCell="A'+(s.freeze+1)+'" activePane="bottomLeft" state="frozen"/>':'')+'</sheetView></sheetViews>'+
    '<sheetFormatPr defaultRowHeight="15"/><cols>'+s.widths.map((w,i)=>'<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+w+'" customWidth="1"/>').join('')+'</cols><sheetData>'+rows+'</sheetData>'+
    (s.filter?'<autoFilter ref="'+s.filter+'"/>':'')+(s.merges.length?'<mergeCells count="'+s.merges.length+'">'+s.merges.map(m=>'<mergeCell ref="'+m+'"/>').join('')+'</mergeCells>':'')+
    '<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.7" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="'+(s.widths.length>7?'landscape':'portrait')+'" fitToWidth="1" fitToHeight="0"/>'+
    '<headerFooter><oddFooter>'+xml('&L&8Apex Group Ltd  ·  '+r.key+' productivity report&R&8Page &P of &N')+'</oddFooter></headerFooter></worksheet>';
  };
  const sheetFiles=Object.fromEntries(sheets.map((s,i)=>['xl/worksheets/sheet'+(i+1)+'.xml',sheetXml(s)]));
  const titles=sheets.map((s,i)=>s.freeze?'<definedName name="_xlnm.Print_Titles" localSheetId="'+i+'">\''+s.name.replace(/'/g,"''")+'\'!$'+s.freeze+':$'+s.freeze+'</definedName>':'').join('')+sheets.map((s,i)=>s.filter?'<definedName name="_xlnm._FilterDatabase" localSheetId="'+i+'" hidden="1">\''+s.name+'\'!'+s.filter.replace(/([A-Z]+)(\d+)/g,'$$$1$$$2')+'</definedName>':'').join('');
  const styles='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="'+main+'"><numFmts count="4"><numFmt numFmtId="164" formatCode="&quot;$&quot;#,##0.00;\\-&quot;$&quot;#,##0.00"/><numFmt numFmtId="165" formatCode="#,##0.00"/><numFmt numFmtId="166" formatCode="0.0%"/><numFmt numFmtId="167" formatCode="d mmm yyyy"/></numFmts>'+
   '<fonts count="'+fonts.length+'">'+fonts.join('')+'</fonts><fills count="'+fills.length+'">'+fills.join('')+'</fills><borders count="'+borders.length+'">'+borders.join('')+'</borders>'+
   '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="'+xfs.length+'">'+xfs.join('')+'</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
  const files={
   '[Content_Types].xml':'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="'+ns+'package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>'+sheets.map((s,i)=>'<Override PartName="/xl/worksheets/sheet'+(i+1)+'.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('')+'</Types>',
   '_rels/.rels':'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="'+ns+'package/2006/relationships"><Relationship Id="rId1" Type="'+rel+'/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="'+ns+'package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>',
   'docProps/core.xml':'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="'+ns+'package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>'+xml(r.key+' productivity report')+'</dc:title><dc:creator>Apex Group Ltd</dc:creator></cp:coreProperties>',
   'xl/workbook.xml':'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="'+main+'" xmlns:r="'+rel+'"><bookViews><workbookView activeTab="0"/></bookViews><sheets>'+sheets.map((s,i)=>'<sheet name="'+xml(s.name)+'" sheetId="'+(i+1)+'" r:id="rId'+(i+1)+'"/>').join('')+'</sheets>'+(titles?'<definedNames>'+titles+'</definedNames>':'')+'</workbook>',
   'xl/_rels/workbook.xml.rels':'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="'+ns+'package/2006/relationships">'+sheets.map((s,i)=>'<Relationship Id="rId'+(i+1)+'" Type="'+rel+'/worksheet" Target="worksheets/sheet'+(i+1)+'.xml"/>').join('')+'<Relationship Id="rId'+(sheets.length+1)+'" Type="'+rel+'/styles" Target="styles.xml"/></Relationships>',
   ...sheetFiles,
   'xl/styles.xml':styles
  };
  return clockZip(files,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
 }

 // ---------- PDF ----------
 const W1=[278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
 const W2=[278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];
 const ansi={'€':128,'…':133,'‘':145,'’':146,'“':147,'”':148,'•':149,'–':150,'—':151,'×':215,'·':183};
 const special={128:556,133:1000,145:222,146:222,147:333,148:333,149:350,150:556,151:1000,183:278,215:584};
 const code=ch=>ansi[ch]??(ch.charCodeAt(0)<256?ch.charCodeAt(0):63);
 const width=(s,size,bold)=>[...String(s)].reduce((n,ch)=>{const c=code(ch);return n+(c>=32&&c<127?(bold?W2:W1)[c-32]:special[c]??556)},0)*size/1000;
 function fit(s,w,size,bold){s=String(s??'');if(width(s,size,bold)<=w)return s;while(s&&width(s+'…',size,bold)>w)s=s.slice(0,-1);return s.trimEnd()+'…'}
 function wrap(s,w,size,bold){
  const lines=[];let line='';
  for(const word of String(s??'').split(/\s+/).filter(Boolean)){
   const next=line?line+' '+word:word;
   if(width(next,size,bold)<=w||!line)line=next;else{lines.push(line);line=word}
  }
  if(line)lines.push(line);
  return lines.map(l=>fit(l,w,size,bold));
 }
 const rgb=h=>[0,2,4].map(i=>(parseInt(h.slice(i,i+2),16)/255).toFixed(3)).join(' ');
 function pdf(r){
  const PW=595.28,PH=841.89,M=40,CW=PW-2*M,BOTTOM=PH-52;
  const pages=[];let ops,y;
  const enc=s=>[...String(s)].map(ch=>{const c=code(ch);return c===40||c===41||c===92?'\\'+ch:c<32?' ':c>126?'\\'+c.toString(8).padStart(3,'0'):ch}).join('');
  const text=(x,yy,s,{size=9,bold=false,color='1F2933',align='left',spacing=0}={})=>{
   const w=width(s,size,bold)+spacing*Math.max(0,[...String(s)].length-1),xx=align==='right'?x-w:align==='center'?x-w/2:x;
   ops.push('BT /'+(bold?'F2':'F1')+' '+size+' Tf '+spacing+' Tc '+rgb(color)+' rg '+xx.toFixed(2)+' '+(PH-yy).toFixed(2)+' Td ('+enc(s)+') Tj ET');
  };
  const rect=(x,yy,w,h,fill)=>ops.push(rgb(fill)+' rg '+x.toFixed(2)+' '+(PH-yy-h).toFixed(2)+' '+w.toFixed(2)+' '+h.toFixed(2)+' re f');
  const line=(x1,y1,x2,y2,color=LINE,wd=0.6)=>ops.push(rgb(color)+' RG '+wd+' w '+x1.toFixed(2)+' '+(PH-y1).toFixed(2)+' m '+x2.toFixed(2)+' '+(PH-y2).toFixed(2)+' l S');
  const newPage=()=>{
   ops=[];pages.push(ops);
   if(pages.length===1){
    rect(0,0,PW,96,NAVY);rect(0,96,PW,3,BLUE);
    text(M,42,'APEX GROUP',{size:22,bold:true,color:'FFFFFF',spacing:1.5});
    text(M,62,'JOB PRODUCTIVITY REPORT',{size:8.5,bold:true,color:SKY,spacing:1.6});
    text(PW-M,42,r.key,{size:16,bold:true,color:'FFFFFF',align:'right'});
    text(PW-M,62,'Prepared '+r.generated,{size:8.5,color:'C9D6E3',align:'right'});
    text(PW-M,76,'FY 2026/27 · KYD',{size:8.5,color:'C9D6E3',align:'right'});
    y=126;
   }else{
    text(M,34,'APEX GROUP',{size:9,bold:true,color:NAVY,spacing:1});
    text(PW-M,34,fit(r.key+' · '+r.name,CW-120,8.5,false),{size:8.5,color:MUTED,align:'right'});
    line(M,42,PW-M,42,BLUE,1.2);
    y=62;
   }
  };
  const need=h=>{if(y+h>BOTTOM)newPage()};
  const heading=(title,next=0)=>{need(44+Math.min(next,320));y+=10;text(M,y+10,title.toUpperCase(),{size:9.5,bold:true,color:NAVY,spacing:0.8});line(M,y+16,PW-M,y+16,BLUE,1.2);y+=26};
  const toneColor=t=>t==='good'?GREEN:t==='bad'?RED:'1F2933';
  // cols: [{label,w,align,bold?}]; rows: arrays of {t,color,bold} or strings
  function table(cols,rows,{size=8.5,total,stripe=true}={}){
   const pad=5,lh=size+3;
   const drawHead=()=>{rect(M,y,CW,18,NAVY);let x=M;for(const c of cols){text(c.align==='right'?x+c.w-pad:x+pad,y+12.5,fit(c.label,c.w-2*pad,7.5,true),{size:7.5,bold:true,color:'FFFFFF',align:c.align==='right'?'right':'left'});x+=c.w}y+=18};
   const whole=18+rows.length*(lh+8)+(total?lh+10:0);
   if(y+whole>BOTTOM&&whole<=320)newPage();else need(18+lh+8);
   drawHead();
   rows.forEach((row,ri)=>{
    const cells=row.map((v,i)=>{const c=typeof v==='object'&&v?v:{t:v};const bold=c.bold||cols[i].bold;return {...c,bold,lines:cols[i].wrap?wrap(c.t??'',cols[i].w-2*pad,c.size||size,bold).slice(0,4):[fit(c.t??'',cols[i].w-2*pad,c.size||size,bold)]}});
    const h=Math.max(...cells.map(c=>c.lines.length))*lh+8;
    if(y+h>BOTTOM){newPage();drawHead()}
    if(stripe&&ri%2)rect(M,y,CW,h,'F7F9FB');
    let x=M;
    cells.forEach((c,i)=>{const col=cols[i];c.lines.forEach((l,k)=>text(col.align==='right'?x+col.w-pad:x+pad,y+4+size+k*lh,l,{size:c.size||size,bold:c.bold,color:c.color||'1F2933',align:col.align==='right'?'right':'left'}));x+=col.w});
    y+=h;line(M,y,PW-M,y);
   });
   if(total){
    const h=lh+10;if(y+h>BOTTOM){newPage();drawHead()}
    rect(M,y,CW,h,SOFT);line(M,y,PW-M,y,NAVY,1.2);let x=M;
    total.forEach((v,i)=>{const c=typeof v==='object'&&v?v:{t:v},col=cols[i];text(col.align==='right'?x+col.w-pad:x+pad,y+5+size,fit(c.t??'',col.w-2*pad,size,true),{size,bold:true,color:c.color||NAVY,align:col.align==='right'?'right':'left'});x+=col.w});
    y+=h;
   }
   y+=6;
  }
  newPage();
  // Title block
  text(M,y,fit(r.name,CW,17,true),{size:17,bold:true,color:NAVY});y+=16;
  for(const l of wrap(r.subtitle,CW,9.5,false).slice(0,2)){text(M,y+2,l,{size:9.5,color:MUTED});y+=13}
  y+=8;
  // Job details grid
  const info=r.info.filter(([k])=>k!=='Customer'&&k!=='Currency'),half=CW/2,rowsN=Math.ceil(info.length/2);
  rect(M,y,CW,rowsN*17+10,SOFT);
  info.forEach(([k,v],i)=>{const cx=M+12+(i%2)*half,cy=y+17+Math.floor(i/2)*17;text(cx,cy,k.toUpperCase(),{size:6.8,bold:true,color:MUTED,spacing:0.4});text(cx+86,cy,fit(v,half-110,9,false),{size:9})});
  y+=rowsN*17+24;
  // KPI tiles
  const gap=8,tw=(CW-gap*(r.kpis.length-1))/r.kpis.length;
  r.kpis.forEach((k,i)=>{const x=M+i*(tw+gap);rect(x,y,tw,52,PALE);rect(x,y,tw,2.5,k.tone==='bad'?RED:k.tone==='good'?GREEN:BLUE);text(x+tw/2,y+27,fit(show(k.value,k.format==='hours'?'n':k.format),tw-8,14,true),{size:14,bold:true,color:toneColor(k.tone)==='1F2933'?NAVY:toneColor(k.tone),align:'center'});text(x+tw/2,y+42,k.label.toUpperCase(),{size:6.5,bold:true,color:MUTED,align:'center',spacing:0.3})});
  y+=66;
  // Comparison
  heading('Cost sheet vs actual');
  table([{label:'',w:215,wrap:true},{label:'Cost sheet',w:100,align:'right'},{label:'Actual so far',w:100,align:'right'},{label:'Difference',w:CW-415,align:'right'}],
   r.comparison.map(c=>{const f=c.format==='hours'?'n':c.format;return [{t:c.label+(c.note?' — '+c.note:''),bold:c.strong},{t:show(c.sheet,f),bold:c.strong},{t:show(c.actual,f),bold:c.strong},{t:c.diff==null?'—':(c.diff>0?'+':'')+show(c.diff,f),bold:true,color:toneColor(c.tone)}]}),
   {size:9,total:['Total job cost',fmtCash(r.summary.estimate),fmtCash(r.summary.actual),{t:r.summary.delta==null?'—':(r.summary.delta>0?'+':'')+fmtCash(r.summary.delta),color:r.summary.tone?toneColor(r.summary.tone):NAVY}]});
  need(30);
  rect(M,y,CW,24,r.summary.tone==='bad'?'FBEDE8':r.summary.tone==='good'?'E7F4EE':SOFT);
  text(M+10,y+15.5,'AGAINST BUDGET',{size:7,bold:true,color:MUTED,spacing:0.5});
  text(M+100,y+15.5,r.summary.verdict,{size:10,bold:true,color:r.summary.tone?toneColor(r.summary.tone):NAVY});
  y+=34;
  if(r.notes.length){
   heading('Notes');
   for(const n of r.notes){const ls=wrap(n,CW-14,8.5,false);need(ls.length*11+4);text(M+2,y+8,'•',{size:8.5,color:BLUE,bold:true});ls.forEach((l,i)=>text(M+12,y+8+i*11,l,{size:8.5,color:'3E4C59'}));y+=ls.length*11+4}
   y+=4;
  }
  heading('Labour by employee',36+r.labour.length*19.5+21);
  if(r.labour.length){
   const s=k=>r.labour.reduce((n,p)=>n+p[k],0),dbl=r.labour.some(p=>p.double);
   const cols=[{label:'Employee',w:dbl?163:213},{label:'Regular h',w:62,align:'right'},{label:'Overtime h',w:62,align:'right'},...(dbl?[{label:'Double OT h',w:50,align:'right'}]:[]),{label:'Total h',w:58,align:'right',bold:true},{label:'Rate / h',w:56,align:'right'},{label:'Labour cost',w:CW-(dbl?163:213)-238-(dbl?50:0),align:'right'}];
   table(cols,r.labour.map(p=>[p.name,fmtN(p.reg),fmtN(p.ot),...(dbl?[fmtN(p.double)]:[]),fmtN(p.hours),p.varies?'Varies':p.rate==null?{t:'Needed',color:RED}:fmtCash(p.rate),p.cost==null?{t:'Rate needed',color:RED}:fmtCash(p.cost)]),
    {total:['Total',fmtN(s('reg')),fmtN(s('ot')),...(dbl?[fmtN(s('double'))]:[]),fmtN(s('hours')),'',r.labour.some(p=>p.cost==null)?{t:'Incomplete',color:RED}:fmtCash(money(...r.labour.map(p=>p.cost)))]});
  }else{text(M,y+8,'No hours recorded for this job yet.',{size:9,color:MUTED});y+=20}
  const hs=r.hours;
  if(r.entries.length){
   heading('Time entries',80);
   need(14);text(M,y+4,[hs.prior?fmtN(hs.prior)+' h before FY':'',fmtN(hs.historical)+' h When I Work',fmtN(hs.live)+' h Apex Clock'].filter(Boolean).join('   ·   '),{size:8,color:MUTED});y+=14;
   const dbl=r.entries.some(x=>x.double),s=k=>r.entries.reduce((n,x)=>n+x[k],0);
   const cols=[{label:'Date',w:58},{label:'Employee',w:92},{label:'Source',w:58},{label:'Site / job',w:dbl?84:118},{label:'Reg h',w:36,align:'right'},{label:'OT h',w:36,align:'right'},...(dbl?[{label:'Dbl h',w:34,align:'right'}]:[]),{label:'Total h',w:40,align:'right',bold:true},{label:'Rate',w:40,align:'right'}];
   cols.push({label:'Cost',w:CW-cols.reduce((n,c)=>n+c.w,0),align:'right'});
   table(cols,r.entries.map(x=>[longDay(x.day),x.person,x.source,x.site,fmtN(x.reg),fmtN(x.ot),...(dbl?[fmtN(x.double)]:[]),fmtN(x.hours),x.rate==null?'—':fmtCash(x.rate),x.cost==null?'—':fmtCash(x.cost)]),
    {size:7.5,total:[r.entries.length+' entries','','','',fmtN(s('reg')),fmtN(s('ot')),...(dbl?[fmtN(s('double'))]:[]),fmtN(s('hours')),'',r.entries.some(x=>x.cost==null)?{t:'Partial',color:RED}:fmtCash(money(...r.entries.map(x=>x.cost)))]});
  }
  if(r.materials.length){
   heading('Materials',36+r.materials.length*19.5+21);
   table([{label:'SKU',w:110},{label:'Description',w:235},{label:'Status',w:80},{label:'Reported cost',w:CW-425,align:'right'}],r.materials.map(m=>[m.sku,m.name,m.status,fmtCash(m.cost)]),{total:['Total','','',fmtCash(money(...r.materials.map(m=>m.cost)))]});
  }
  if(r.invoices.length){
   heading('Invoices this FY',36+r.invoices.length*19.5+21);
   table([{label:'Invoice',w:140},{label:'Date',w:120},{label:'Status',w:120},{label:'Total',w:CW-380,align:'right'}],r.invoices.map(v=>[v.number,longDay(v.day),v.status,fmtCash(v.value)]),{total:['Total','','',fmtCash(money(...r.invoices.map(v=>v.value)))]});
  }
  need(30);y+=6;
  for(const l of wrap('Labour uses each person\'s dated FY rate, staff rate or job rate, with overtime multipliers. Productivity = budget hours × work complete ÷ hours worked. FY profit = FY invoices less recorded FY costs.',CW,7.5,false)){text(M,y,l,{size:7.5,color:MUTED});y+=10}
  // Footers
  pages.forEach((p,i)=>{ops=p;line(M,PH-36,PW-M,PH-36);text(M,PH-24,'Apex Group Ltd  ·  '+r.key+' productivity report  ·  Confidential',{size:7.5,color:MUTED});text(PW-M,PH-24,'Page '+(i+1)+' of '+pages.length,{size:7.5,color:MUTED,align:'right'})});
  // Assemble
  const objs=[];
  const add=s=>{objs.push(s);return objs.length};
  const catalog=add(''),pagesId=add(''),f1=add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'),f2=add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const meta=add('<< /Title ('+enc(r.key+' productivity report')+') /Author (Apex Group Ltd) /Creator (Apex Clock) >>');
  const kids=pages.map(p=>{const body=p.join('\n'),c=add('<< /Length '+body.length+' >>\nstream\n'+body+'\nendstream');return add('<< /Type /Page /Parent '+pagesId+' 0 R /MediaBox [0 0 '+PW+' '+PH+'] /Resources << /Font << /F1 '+f1+' 0 R /F2 '+f2+' 0 R >> >> /Contents '+c+' 0 R >>')});
  objs[catalog-1]='<< /Type /Catalog /Pages '+pagesId+' 0 R >>';
  objs[pagesId-1]='<< /Type /Pages /Kids ['+kids.map(k=>k+' 0 R').join(' ')+'] /Count '+kids.length+' >>';
  let out='%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';const offsets=[];
  objs.forEach((o,i)=>{offsets.push(out.length);out+=(i+1)+' 0 obj\n'+o+'\nendobj\n'});
  const xref=out.length;
  out+='xref\n0 '+(objs.length+1)+'\n0000000000 65535 f \n'+offsets.map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size '+(objs.length+1)+' /Root '+catalog+' 0 R /Info '+meta+' 0 R >>\nstartxref\n'+xref+'\n%%EOF';
  const bytes=new Uint8Array(out.length);for(let i=0;i<out.length;i++)bytes[i]=out.charCodeAt(i)&255;
  return new Blob([bytes],{type:'application/pdf'});
 }
 function save(blob,name){
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(a.href),30000);
 }
 return {build,xlsx,pdf,save,fileName,width};
})();
if(typeof module!=='undefined')module.exports=JobReport;
