// Minimal OOXML workbook. Inline strings stay literal, including formula-like job names.
function clockWorkbook(rows){
 const xml=s=>String(s??'').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
 const ns='http://schemas.openxmlformats.org/', rel=ns+'officeDocument/2006/relationships', sheet=ns+'spreadsheetml/2006/main';
 const links=(type,target)=>`<Relationships xmlns="${ns}package/2006/relationships"><Relationship Id="rId1" Type="${rel}/${type}" Target="${target}"/></Relationships>`;
 const files={
 '[Content_Types].xml':`<Types xmlns="${ns}package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`,
 '_rels/.rels':links('officeDocument','xl/workbook.xml'),
 'xl/workbook.xml':`<workbook xmlns="${sheet}" xmlns:r="${rel}"><sheets><sheet name="Apex Clock" sheetId="1" r:id="rId1"/></sheets></workbook>`,
 'xl/_rels/workbook.xml.rels':links('worksheet','worksheets/sheet1.xml'),
 'xl/worksheets/sheet1.xml':`<worksheet xmlns="${sheet}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="2" width="36" customWidth="1"/><col min="3" max="40" width="19" customWidth="1"/></cols><sheetData>${rows.map(row=>'<row>'+row.map(v=>Number.isFinite(v)?`<c><v>${v}</v></c>`:`<c t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`).join('')+'</row>').join('')}</sheetData></worksheet>`
 };
 return clockZip(files,'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
}
function clockExcel(name,rows){
 const link=document.createElement('a');
 link.href=URL.createObjectURL(clockWorkbook(rows));link.download=name+'.xlsx';link.click();
 setTimeout(()=>URL.revokeObjectURL(link.href),30000);
}
// Stored (uncompressed) ZIP container for OOXML files.
function clockZip(files,type){
 const enc=new TextEncoder(),parts=[],directory=[];
 let offset=0,size=0;
 const u16=n=>[n&255,n>>>8&255],u32=n=>[...u16(n),...u16(n>>>16)];
 for(const [name,body] of Object.entries(files)){
  const bytes=enc.encode(body),path=enc.encode(name);
  let crc=-1;
  for(const byte of bytes){
   crc^=byte;
   for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);
  }
  const header=[20,0,0,0,0,0,0,0,33,0,...u32(~crc),...u32(bytes.length),...u32(bytes.length),...u16(path.length),0,0];
  const local=new Uint8Array([80,75,3,4,...header,...path]);
  const index=new Uint8Array([80,75,1,2,20,0,...header,...Array(10).fill(0),...u32(offset),...path]);
  directory.push(index);parts.push(local,bytes);offset+=local.length+bytes.length;size+=index.length;
 }
 const count=directory.length;
 return new Blob([...parts,...directory,new Uint8Array([80,75,5,6,0,0,0,0,...u16(count),...u16(count),...u32(size),...u32(offset),0,0])],{type});
}
if(typeof module!=='undefined')module.exports={clockWorkbook,clockZip};
