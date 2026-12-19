from playwright.sync_api import sync_playwright
import copy
source={'orders':{'SG-11137':{'status':'invoiced','name':'Synthetic customer','value':7647,'day':'2026-11-04'}},
 'invoices':{'one':{'codes':['SG-11137'],'value':7647,'lines':[]}},'materials':{'one':{'status':'matched','codes':['SG-11137'],'cost':2369.84}},
 'hours':{'entry1':{'person':'Alex Example','day':'2026-11-05','start':'2026-11-05T07:00:00-05:00','end':'2026-11-05T16:00:00-05:00','company':'Apex Group','site':'AP-1','reg':8,'ot':1,'double':0,'break_min':60,'codes':[],'ap':['AP-1']}},
 'projects':{'AP-1':['SG-11137']}}
packet={'source':source,'mappings':[],'rates':[]}
data={'techs':[{'id':1,'name':'Alex Example','active':True}],'subs':[],'jobs':[{'id':2,'name':'Demo','active':True,'zoho_number':'SG-11137'},{'id':12,'name':'Manual only','active':False,'zoho_number':'SG-12','stock_items':[]}],'tech_time':[],'punches':[],'shifts':[],'open_tech_time':[],'events':[]}
source['orders']['SG-11137']['title']='Synthetic screens'
source['orders']['SG-12']=dict(name='Another',status='confirmed',day='2026-07-01',value=5000)
source['orders']['SG-13']=dict(name='Large',status='confirmed',day='2026-07-01',value=50001)
source['materials']['unverified']=dict(status='review',codes=['SG-222'],name='Example screen',sku='AP-9',qty=1,invoice_qty=0,cost=123)
def handle(route):
 url=route.request.url
 if url.startswith('http://127.0.0.1:'):return route.continue_()
 resp={}
 if url.endswith(('clock_office_sheet','clock_admin_data')):
  resp=copy.deepcopy(data)
  resp['jobs'][0]['estimate']=packet.get('budgets',{}).get('SG-11137',{}).get('sheet')
 if url.endswith('clock_admin_labour'):resp={'ot_day':8,'ot_week':40}
 if url.endswith('clock_fy_productivity'):resp=packet
 if url.endswith('clock_fy_budget'):
  a=route.request.post_data_json
  payload=a['p_data']
  packet.setdefault('budgets',{}).setdefault(a['p_job'],{})['sheet' if 'sheets' in payload else 'inputs']=payload
  resp={'ok':True}
 if url.endswith('clock_import_wiw'):
  rows=route.request.post_data_json['p_rows']
  assert len(rows)==1
  source['hours']['daily']=rows[0]
  resp={'added':1,'skipped':0}
 if url.endswith('clock_fy_override'):
  a=route.request.post_data_json
  overrides=packet.setdefault('budgets',{}).setdefault(a['p_job'],{}).setdefault('overrides',{})
  for k,v in a['p_changes'].items():
   if v is None:overrides.pop(k,None)
   else:overrides[k]=v
  resp={'overrides':overrides}
 if url.endswith('clock_fy_list'):
  a=route.request.post_data_json
  packet.setdefault('budgets',{}).setdefault(a['p_job'],{})['listed']=a['p_listed']
  resp={'ok':True,'listed':a['p_listed']}
 if url.endswith('clock_jobs_list'):
  a=route.request.post_data_json
  packet.setdefault('budgets',{}).setdefault(a['p_job'],{})['jobs_listed']=a['p_listed']
  resp={'ok':True,'listed':a['p_listed']}
 if url.endswith('clock_fy_productivity_edit'):
  a=route.request.post_data_json
  if a['p_kind']=='rate':packet['rates'].append(dict(person=a['p_key'],**a['p_value']))
  else:packet['mappings'].append(dict(kind=a['p_kind'],source_key=a['p_key'],target=a['p_value']['target']))
  resp={'ok':True}
 route.fulfill(json=resp,headers={'Access-Control-Allow-Origin':'*'})
with sync_playwright() as pw:
 try:browser=pw.chromium.launch(channel='chrome')
 except Exception:browser=pw.chromium.launch()
 page=browser.new_page(viewport={'width':1280,'height':800})
 errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 page.route('**/*',handle)
 page.add_init_script("sessionStorage.apexclock_admin='synthetic'")
 page.goto('http://127.0.0.1:8034/admin.html')
 page.click('[data-tab=productivity]')
 page.wait_for_selector('#fy-content table')
 def order_ids():return page.locator('[data-open]').evaluate_all('(rows)=>rows.map(row=>row.dataset.open)')
 # Only jobs with a cost sheet are listed; others are added by hand
 assert order_ids()==[] and 'No jobs on the list yet' in page.inner_text('#fy-content')
 page.click('#fy-add')
 page.fill('#fy-add-q','SG-1')
 for k in ['SG-11137','SG-13','SG-12']:
  page.click('[data-fy-add="%s"]'%k)
  page.wait_for_selector('[data-fy-add="%s"]'%k,state='detached',timeout=5000)
 page.click('#fy-add-dlg button:text("Done")')
 assert all(packet['budgets'][k]['listed'] is True for k in ['SG-11137','SG-13','SG-12'])
 assert order_ids()==['SG-11137','SG-13','SG-12']
 # Manual Jobs inclusion is independent from Productivity listing and survives tab changes.
 page.click('[data-fy-jobs="SG-12"]')
 assert packet['budgets']['SG-12']['jobs_listed'] is True
 page.click('[data-tab=match]')
 page.wait_for_selector('[data-active-row][data-job-id="12"]',timeout=5000)
 assert 'Added manually' in page.inner_text('[data-active-row][data-job-id="12"]')
 page.click('[data-tab=productivity]')
 page.wait_for_selector('[data-fy-jobs="SG-12"]')
 page.click('[data-fy-jobs="SG-12"]')
 assert packet['budgets']['SG-12']['jobs_listed'] is False
 page.click('[data-tab=match]')
 page.wait_for_selector('#jh-list')
 assert page.locator('[data-active-row][data-job-id="12"]').count()==0
 page.click('[data-tab=productivity]')
 page.click('[data-sort=day]')
 assert order_ids()==['SG-12','SG-13','SG-11137']
 page.click('[data-sort=key]')
 assert order_ids()==['SG-12','SG-13','SG-11137']
 page.click('[data-sort=day]')
 assert order_ids()[0]=='SG-11137'
 page.locator('#fy-search').fill('SG-11137')
 assert '$2,369.84' in page.inner_text('#fy-content')
 assert 'Rate required' in page.inner_text('#fy-content')
 page.click('[data-tab=settings]')
 page.select_option('#fy-rate-person','tech:1')
 page.fill('#fy-rate-value','10')
 page.click('#fy-rate-save')
 page.wait_for_selector('#fy-rate-list td:text("10.00")')
 page.click('[data-tab=productivity]')
 assert '$95.00' in page.inner_text('#fy-content')
 assert '$5,182.16' in page.inner_text('#fy-content')
 page.fill('#fy-search','screens')
 page.click('[data-open="SG-11137"] td:nth-child(2)')
 assert 'Synthetic screens' in page.inner_text('#fy-detail')
 rate='#fy-job-rates input'
 page.fill(rate,'32.50')
 page.click('#fy-job-rates button')
 page.wait_for_selector('#fy-job-rates td:text("$308.75")',timeout=5000)
 page.fill(rate,'')
 page.click('#fy-job-rates button')
 page.wait_for_selector('#fy-job-rates td:text("$95.00")',timeout=5000)
 page.click('summary:text("Edit sales order")')
 page.fill('#fy-amounts [name=value]','8200')
 page.fill('#fy-amounts [name=revenue]','7000')
 page.click('#fy-amounts button')
 assert not packet['budgets']['SG-11137']['overrides']
 page.fill('#fy-amounts [name=valueNote]','Revised quote')
 page.fill('#fy-amounts [name=revenueNote]','Invoice test')
 page.click('#fy-amounts button')
 page.wait_for_selector('#fy-detail td:text("$4,535.16")',timeout=5000)
 assert 'Manual' in page.inner_text('#fy-detail')
 page.fill('#fy-amounts [name=value]','')
 page.fill('#fy-amounts [name=revenue]','')
 page.click('#fy-amounts button')
 page.wait_for_selector('#fy-detail td:text("$5,182.16")',timeout=5000)
 import openpyxl,io
 wb=openpyxl.Workbook()
 for row in [['Final material cost',1500],['Landed KYD',2500],['Labour',420,None,12],['Bucking',30],['Total Install',450],['Finishing works',200],['Removal',100],['Project total',7350],[None,7650]]:wb.active.append(row)
 out=io.BytesIO();wb.save(out)
 page.set_input_files('#fy-file',dict(name='test.xlsx',mimeType='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer=out.getvalue()))
 page.click('#fy-preview button',timeout=5000)
 page.wait_for_selector('#fy-detail-body :text("test.xlsx")',timeout=5000)
 assert '$3,250.00' in page.inner_text('#fy-detail')
 assert 'Finishing works · $200.00' in page.inner_text('#fy-detail')
 assert 'Removal · $100.00' in page.inner_text('#fy-detail')
 assert '$7,650.00' in page.inner_text('#fy-detail')
 assert '3.00' in page.inner_text('#fy-detail')
 summary='#fy-detail .fy-cost-total'
 assert '$785.16 under (24.2%)' in page.inner_text(summary)
 page.fill('#fy-adjust input[name=other]','800')
 page.click('#fy-adjust button')
 page.wait_for_selector(summary+' strong:text("$14.84 over (0.5%)")',timeout=5000)
 page.fill('#fy-adjust input[name=other]','25')
 page.click('#fy-adjust button')
 page.wait_for_selector('#fy-detail-body :text("$2,489.84")',timeout=5000)
 assert '$760.16 under (23.4%)' in page.inner_text(summary)
 page.keyboard.press('Escape')
 page.fill('#fy-search','')
 page.fill('#fy-min','5000')
 page.fill('#fy-max','50000')
 assert page.locator('[data-open]').count()==2
 totals=page.inner_text('#fy-content .fy-cost-total')
 assert '1 of 2 jobs compared' in totals and '$760.16 under' in totals
 page.fill('#fy-max','5100')
 assert 'No comparable jobs' in page.inner_text('#fy-content .fy-cost-total')
 page.fill('#fy-max','50000')
 assert page.locator('[data-open]').first.get_attribute('data-open')=='SG-11137'
 page.click('[data-sort=value]')
 assert page.locator('[data-open]').first.get_attribute('data-open')=='SG-12'
 page.click('[data-fy-mode=material]')
 page.click('[data-fy-key="SG-222"]')
 page.fill('#fy-amounts [name=revenue]','6100')
 page.fill('#fy-amounts [name=revenueNote]','FY test')
 page.click('#fy-amounts button')
 page.wait_for_selector('#fy-detail td:text("$6,100.00")',timeout=5000)
 page.click('#fy-detail button:text("Close")')
 page.click('[data-fy-mode=jobs]')
 page.click('#fy-reset')
 page.click('#fy-add')
 page.fill('#fy-add-q','SG-222')
 page.click('[data-fy-add="SG-222"]')
 page.wait_for_selector('[data-fy-add="SG-222"]',state='detached',timeout=5000)
 page.click('#fy-add-dlg button:text("Done")')
 page.fill('#fy-search','SG-222')
 assert 'Manual' in page.inner_text('#fy-content')
 assert 'Review' in page.inner_text('#fy-content')
 packet['source']['hours']['prior']=dict(source['hours']['entry1'],day='2026-03-30',start='2026-03-30T07:00:00-05:00',end='2026-03-30T16:00:00-05:00',priorJob='SG-11137')
 page.click('#fy-reset')
 page.click('#fy-refresh')
 page.wait_for_selector('#fy-content small:text("9.00 before FY")',timeout=5000)
 page.select_option('#fy-filter','prior')
 assert order_ids()==['SG-11137']
 page.click('[data-open="SG-11137"] td:nth-child(2)')
 assert '9.00 h before 1 Apr 2026' in page.inner_text('#fy-detail')
 # Saved $25 direct cost survives refresh. FY profit excludes prior labour.
 assert "$5,157.16" in page.inner_text("#fy-detail")
 page.keyboard.press('Escape')
 page.click('[data-fy-mode=allocation]')
 page.fill('#fy-search','')
 page.click('[data-fy-action=entry]')
 page.select_option('#fy-map-value','indirect')
 page.click('#fy-map-save')
 page.wait_for_function("document.getElementById('fy-dialog').open === false")
 assert 'indirect' in page.inner_text('#fy-content')
 # Remove a job from the list (kept in the data, can be added back)
 page.click('[data-fy-mode=jobs]')
 page.click('#fy-reset')
 page.once('dialog',lambda d:d.accept())
 page.click('[data-fy-remove="SG-12"]')
 page.wait_for_selector('[data-open="SG-12"]',state='detached',timeout=5000)
 assert packet['budgets']['SG-12']['listed'] is False and 'SG-11137' in order_ids()
 # a job with a cost sheet is listed without being added
 packet['budgets']['SG-11137'].pop('listed')
 page.click('#fy-refresh')
 page.wait_for_selector('[data-open="SG-11137"]',timeout=5000)
 # In-stock valuation is provisional. Manual and recorded amounts replace it.
 data['jobs'][0].update(stock_value=5000.29,stock_items=[dict(id='fixture',qty=1,sku='SG-11137 12345',name='Test windows',src='valuation',value=5000.29)])
 item=source['materials'].pop('one')
 page.click('#fy-refresh')
 page.wait_for_selector('[data-open="SG-11137"]:has-text("Zoho stock")',timeout=5000)
 page.click('[data-open="SG-11137"] td:nth-child(2)')
 assert '$5,000.29' in page.inner_text('#fy-detail') and 'SG-11137 12345' in page.inner_text('#fy-detail')
 page.fill('#fy-adjust input[name=materials]','4444')
 page.click('#fy-adjust button')
 page.wait_for_selector('#fy-detail td:text("$4,444.00")',timeout=5000)
 page.fill('#fy-adjust input[name=materials]','')
 page.click('#fy-adjust button')
 page.wait_for_selector('#fy-detail :text("Zoho stock · provisional")',timeout=5000)
 page.keyboard.press('Escape')
 source['materials']['one']=item
 page.click('#fy-refresh')
 page.wait_for_selector('[data-open="SG-11137"]:has-text("$2,369.84")',timeout=5000)
 assert 'Zoho stock' not in page.inner_text('[data-open="SG-11137"]')
 page.click('[data-tab=now]')
 page.wait_for_selector('#now-ready [data-jobopen="2"]',timeout=5000)
 assert 'no cost sheet' not in page.inner_text('#now-ready')
 page.click('[data-tab=match]')
 page.wait_for_selector('[data-active-row]')
 assert '12.00' in page.inner_text('[data-active-row]')
 page.click('[data-active-row]')
 page.wait_for_selector('#jd-est:has-text("test.xlsx")',timeout=5000)
 page.click('#jd-back')
 from datetime import datetime
 wb=openpyxl.Workbook()
 wb.active.title='Apex Group'
 wb.active.append(['First Name','Last Name','Date','Start Time','End Time','Unpaid Breaks','Regular','OT','Double OT','Job Site'])
 wb.active.append(['Alex','Example',datetime(2026,4,2),datetime(2026,4,2,7),datetime(2026,4,2,16),60,8,0,0,'SG-11137'])
 out=io.BytesIO();wb.save(out)
 upload=dict(name='daily.xlsx',mimeType='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer=out.getvalue())
 page.set_input_files('#wiw-import',upload)
 page.wait_for_selector('#wiw-review:has-text("SG-11137 +8.00 h")',timeout=5000)
 page.click('#wiw-review button:has-text("Import matched hours")')
 page.wait_for_selector('#wiw-review:has-text("1 entries added")',timeout=5000)
 page.set_input_files('#wiw-import',upload)
 page.wait_for_selector('#wiw-review:has-text("1 duplicates")',timeout=5000)
 wb=openpyxl.Workbook()
 for row in [['Final material cost',8000],['Landed KYD',9500],['Labour',1800],['Flights & Hotel',1000],['Total Install',2800],['Project total',17500]]:wb.active.append(row)
 out=io.BytesIO();wb.save(out)
 sheet=dict(upload,name='budget.xlsx',buffer=out.getvalue())
 page.click('[data-active-row]')
 page.set_input_files('#jd-file',sheet)
 page.fill('#jd-sheets [data-budget-rate]','50',timeout=5000)
 assert page.inner_text('#jd-sheets [data-budget-hours]')=='36.00'
 page.click('#jd-back')
 page.click('[data-tab=productivity]')
 page.click('[data-open="SG-11137"] td:nth-child(2)',timeout=5000)
 page.set_input_files('#fy-file',sheet)
 page.wait_for_selector('#fy-preview [data-budget-rate]',timeout=5000)
 assert '40.00 h' in page.inner_text('#fy-preview')
 assert 'Flights & Hotel' in page.inner_text('#fy-preview')
 page.fill('#fy-preview [data-budget-rate]','50')
 page.click('#fy-preview button')
 page.wait_for_selector('#fy-detail-body :text("budget.xlsx")',timeout=5000)
 saved=packet['budgets']['SG-11137']['sheet']['sheets'][0]
 assert saved['labour_hrs']==36 and saved['total']==17500 and saved['extras_total']==1000
 assert not errors,errors
 print('Productivity browser: reconciliation, effective rate recalculation and manual allocation passed')
 browser.close()
