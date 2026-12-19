import openpyxl,csv,re,glob,collections,hashlib,json,os,sys
from decimal import Decimal
from datetime import datetime
root=sys.argv[1]
output=sys.argv[2]
def files(p):return sorted(glob.glob(root+'/**/'+p,recursive=True))
def csvs(p):
 for f in files(p):
  with open(f,encoding='utf-8-sig',newline='') as h:
   yield from csv.DictReader(h)
def num(x):return float(x or 0)
def norm(x):return ' '.join(str(x or '').strip().split())
def sg(x):return sorted(set('SG-'+i for i in re.findall(r'(?<![A-Z0-9])SG\s*-\s*(\d+)(?!\d)',str(x or ''),re.I)))
def ap(x):return sorted(set('AP-'+i for i in re.findall(r'(?<![A-Z0-9])AP\s*-\s*(\d+)(?!\d)',str(x or ''),re.I)))
def key(*v):return hashlib.sha256(json.dumps(v,sort_keys=True).encode()).hexdigest()
def fy(d):return '2026-04-01'<=d<='2027-03-31'
orders={}; invoices={}; products=collections.defaultdict(list); proj=collections.defaultdict(set)
for r in csvs('Sales_Order*.csv'):
 assert r['Currency Code']=='KYD'
 if not fy(r['Order Date']):continue
 k=r['SalesOrder Number']; v=dict(sg=k,day=r['Order Date'],status=r['Status'],name=r['Customer Name'],value=num(r['Total']),ref=r['Reference#'],id=r['SalesOrder ID'])
 if k in orders:assert orders[k]==v
 orders[k]=v
 for a in ap(r['Project Name']+' '+r['Reference#']+' '+r['Item Desc']):proj[a].add(k)
for r in csvs('Invoice*.csv'):
 if not fy(r['Invoice Date']) or r['Invoice Status'].lower() in ('void','draft'):continue
 assert r['Currency Code']=='KYD'
 k=r['Invoice ID']; codes=sg(' '.join([r['Sales Order Number'],r['PurchaseOrder'],r['SKU'],r['Item Name']]))
 v=invoices.setdefault(k,dict(number=r['Invoice Number'],day=r['Invoice Date'],status=r['Invoice Status'],name=r['Customer Name'],value=num(r['Total']),codes=set(),lines=[]))
 assert v['value']==num(r['Total'])
 v['codes'].update(codes); v['lines'].append(dict(product=r['Product ID'],qty=num(r['Quantity']),price=num(r['Item Total']),codes=codes))
 for a in ap(r['Project Name']):
  for c in codes:proj[a].add(c)
 for p in [r['Product ID']]:
  if p:products[p].append(dict(invoice=k,qty=num(r['Quantity']),price=num(r['Item Total']),codes=codes))
for v in invoices.values():v['codes']=sorted(v['codes'])
mat={}; w=openpyxl.load_workbook(files('Profit By Item.xlsx')[0],read_only=True,data_only=True)
for s in w:
 s.reset_dimensions(); it=iter(s.values); h=next(it)
 for r in it:
  d=dict(zip(h,r)); p=str(d.get('product_id') or '')
  if not p:continue
  codes=sg(str(d.get('sku') or '')+' '+str(d.get('product_code') or ''))
  if not codes or num(d['sales_price'])!=0:continue
  assert p not in mat
  lines=products[p]; qty=sum(l['qty'] for l in lines)
  codes2=set(c for l in lines for c in l['codes'])
  reason='matched' if len(codes)==1 and lines and abs(qty-num(d['quantity_sold']))<0.00001 and all(l['price']==0 for l in lines) and codes2==set(codes) else 'review: multiple orders' if len(codes)>1 or codes2-set(codes) else 'review: invoice quantity or reference'
  mat[p]=dict(product=p,codes=codes,name=d['product_code'],sku=d['sku'],qty=num(d['quantity_sold']),invoice_qty=qty,cost=num(d['total_cost']),status=reason)
hours={}; repeats=0; raw=0
for f in files('Timesheets*.xlsx'):
 w=openpyxl.load_workbook(f,read_only=True,data_only=True)
 for s in w:
  if s.title not in ('Apex Group','G-Tech','No Schedule'):continue
  s.reset_dimensions();it=iter(s.values); h=next(it)
  for i,r in enumerate(it,2):
   d=dict(zip(h,r))
   if not isinstance(d.get('Date'),datetime):continue
   day=d['Date'].date().isoformat()
   if not fy(day):continue
   raw+=1
   person=norm(d['First Name']+' '+d['Last Name'])
   site=norm(d['Job Site']); start=d['Start Time'];end=d['End Time']
   invalid=not isinstance(start,datetime) or not isinstance(end,datetime) or end<=start
   v=dict(person=person,day=day,start=start.isoformat()+'-05:00' if isinstance(start,datetime) else None,end=end.isoformat()+'-05:00' if isinstance(end,datetime) else None,invalid=invalid,company=s.title,site=site,reg=num(d['Regular']),ot=num(d['OT']),double=num(d['Double OT']),break_min=num(d['Unpaid Breaks']),codes=sg(site),ap=ap(site))
   k=key(person,day,v['start'],v['end'],site,s.title)
   if k in hours:
    assert hours[k]==v,(f,i)
    repeats+=1
   else: hours[k]=v
# guard overlapping records in source; require manual review of conflicting records
groups=collections.defaultdict(list)
for k,v in hours.items():groups[(v['person'].lower(),v['day'])].append((k,v))
for group in groups.values():
 for k,v in group:
  v['conflict']=v['invalid'] or any(k!=k2 and not v2['invalid'] and v['start']<v2['end'] and v2['start']<v['end'] for k2,v2 in group)
for k,v in orders.items():
 if v['status'] not in ('draft','void'): pass
pack=dict(orders=orders,invoices=invoices,materials=mat,hours=hours,projects={k:sorted(v) for k,v in proj.items()})
with open(output,'w') as f:json.dump(pack,f,separators=(',',':'),ensure_ascii=False)
print('orders',len(orders),'valid',sum(v['status'] not in ('draft','void') for v in orders.values()),'invoices',len(invoices),'hours',len(hours),'duplicates',repeats,'hours by company',{c:round(sum(v['reg']+v['ot']+v['double'] for v in hours.values() if v['company']==c),2) for c in ('Apex Group','No Schedule','G-Tech')})
print('overlap',sum(v['conflict'] for v in hours.values()))
for s in sorted(set(v['status'] for v in mat.values())):print('material',s,sum(v['status']==s for v in mat.values()),round(sum(v['cost'] for v in mat.values() if v['status']==s),2))
print('unique sites',len(set(v['site'] for v in hours.values())))
