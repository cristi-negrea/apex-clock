# Per-job productivity report: Excel and PDF downloads from the job dialog.
# Run: python3 -m http.server 8034 & python3 tests/jobreport_browser.py [output folder]
import sys,io,os,zipfile
from playwright.sync_api import sync_playwright
out=sys.argv[1] if len(sys.argv)>1 else '/tmp'
def entry(person,day,reg,ot=0,site='AP-1 Synthetic Court'):
 return {'person':person,'day':day,'start':day+'T07:00:00-05:00','end':day+'T16:00:00-05:00','company':'Apex Group','site':site,'reg':reg,'ot':ot,'double':0,'break_min':60,'codes':[],'ap':['AP-1']}
hours={}
for i,(p,d,r,o) in enumerate([('Alex Example','2026-11-02',8,1),('Alex Example','2026-11-03',8,0),('Sam Sample','2026-11-02',8,0),('Sam Sample','2026-11-03',7.5,0),('Jo Demo','2026-11-04',6,0),('Alex Example','2026-11-04',8,2)]):hours['e%d'%i]=entry(p,d,r,o)
source={'orders':{'SG-11137':{'status':'invoiced','name':'Synthetic Customer Ltd','value':7650,'day':'2026-10-28','title':'Hurricane screens & shutters','items':['Motorized screens','Crimsafe doors'],'project':'AP-1 Synthetic Court','ref':'QX100200','rep':'Pat Rep'}},
 'invoices':{'i1':{'codes':['SG-11137'],'number':'INV-00421','day':'2026-11-10','status':'paid','value':3825,'lines':[]},'i2':{'codes':['SG-11137'],'number':'INV-00450','day':'2026-12-01','status':'sent','value':3825,'lines':[]}},
 'materials':{'m1':{'status':'matched','codes':['SG-11137'],'cost':1840.5,'sku':'SG-11137-SCR','name':'Motorized screen kit'},'m2':{'status':'matched','codes':['SG-11137'],'cost':529.34,'sku':'SG-11137-CRM','name':'Crimsafe door frame'}},
 'hours':hours,'projects':{'AP-1':['SG-11137']}}
packet={'source':source,'mappings':[],'rates':[{'person':'tech:1','effective':'2026-04-01','rate':28,'ot':1.5,'double_ot':2},{'person':'sub:5','effective':'2026-04-01','rate':18,'ot':1.5,'double_ot':2}],
 'budgets':{'SG-11137':{'sheet':{'file':'SG-11137 cost sheet.xlsx','sheets':[{'name':'Motorized Screens','used':True,'supplier':2000,'landed':2500,'labour':1350,'labour_hrs':30,'bucking':150,'extras_total':300,'extras':[{'label':'Removal','amount':300}],'total':7650}]},'inputs':{'progress':70,'consumables':95}}}}
data={'techs':[{'id':1,'name':'Alex Example','active':True}],'subs':[{'id':5,'name':'Sam Sample','active':True,'rate':18},{'id':6,'name':'Jo Demo','active':True}],'jobs':[{'id':2,'name':'Synthetic Court','active':True,'zoho_number':'SG-11137'}],'tech_time':[],'punches':[],'shifts':[],'open_tech_time':[],'events':[]}
def handle(route):
 url=route.request.url
 if url.startswith('http://127.0.0.1:'):return route.continue_()
 resp={}
 if url.endswith(('clock_office_sheet','clock_admin_data')):resp=data
 if url.endswith('clock_admin_labour'):resp={'ot_day':8,'ot_week':40}
 if url.endswith('clock_fy_productivity'):resp=packet
 route.fulfill(json=resp,headers={'Access-Control-Allow-Origin':'*'})
with sync_playwright() as pw:
 browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM') or None)
 page=browser.new_page(viewport={'width':1280,'height':800},accept_downloads=True)
 errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 page.route('**/*',handle)
 page.add_init_script("sessionStorage.apexclock_admin='synthetic'")
 page.goto('http://127.0.0.1:8034/admin.html')
 page.click('[data-tab=productivity]')
 page.wait_for_selector('#fy-content table')
 page.click('[data-open="SG-11137"] td:nth-child(2)')
 page.wait_for_selector('#fy-report-pdf')
 page.screenshot(path=os.path.join(out,'jobreport-dialog.png'))
 files={}
 for kind in ['xlsx','pdf']:
  with page.expect_download() as d:page.click('#fy-report-'+kind)
  dl=d.value;path=os.path.join(out,dl.suggested_filename);dl.save_as(path);files[kind]=path
  assert dl.suggested_filename.startswith('SG-11137 Synthetic Customer Ltd - Productivity Report ') and dl.suggested_filename.endswith('.'+kind),dl.suggested_filename
 assert not errors,errors
 browser.close()
import openpyxl
wb=openpyxl.load_workbook(files['xlsx'])
assert wb.sheetnames==['Summary','Labour','Time entries','Materials & invoices'],wb.sheetnames
labour=wb['Labour']
names=[labour.cell(r,1).value for r in range(7,10)]
assert names==['Alex Example','Sam Sample','Jo Demo'],names
assert labour['E10'].value=='=SUM(E7:E9)'
assert labour['G7'].value==28*24+28*1.5*3,labour['G7'].value
assert labour['G9'].value=='Rate needed'
text=' '.join(str(c.value) for row in wb['Summary'].iter_rows() for c in row if c.value is not None)
for s in ['SG-11137','Synthetic Customer Ltd','Cost sheet vs actual','FY profit on recorded costs','Removal $300.00','hours have no hourly rate']:assert s in text,s
from pypdf import PdfReader
pdf=PdfReader(files['pdf']);body='\n'.join(p.extract_text() for p in pdf.pages)
for s in ['APEX GROUP','JOB PRODUCTIVITY REPORT','Synthetic Customer Ltd','Labour by employee'.upper(),'Alex Example','INV-00421','Motorized screen kit','Page 1 of']:assert s in body,s
print('Job report: Excel workbook (4 sheets, formulas, rates) and PDF (%d pages) passed'%len(pdf.pages))
