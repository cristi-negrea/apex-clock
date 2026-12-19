from playwright.sync_api import sync_playwright
import copy
source={'orders':{'SG-11137':{'status':'invoiced','name':'Synthetic customer','value':7647,'day':'2026-11-04'}},
 'invoices':{'one':{'codes':['SG-11137'],'value':7647,'lines':[]}},'materials':{'one':{'status':'matched','codes':['SG-11137'],'cost':2369.84}},
 'hours':{'entry1':{'person':'Alex Example','day':'2026-11-05','start':'2026-11-05T07:00:00-05:00','end':'2026-11-05T16:00:00-05:00','company':'Apex Group','site':'AP-1','reg':8,'ot':1,'double':0,'break_min':60,'codes':[],'ap':['AP-1']}},
 'projects':{'AP-1':['SG-11137']}}
packet={'source':source,'mappings':[],'rates':[]}
data={'techs':[{'id':1,'name':'Alex Example','active':True}],'subs':[],'jobs':[{'id':2,'name':'Demo','active':True,'zoho_number':'SG-11137'}],'tech_time':[],'punches':[],'shifts':[],'open_tech_time':[],'events':[]}
def handle(route):
 url=route.request.url
 if url.startswith('http://127.0.0.1:'):return route.continue_()
 resp={}
 if url.endswith(('clock_office_sheet','clock_admin_data')):resp=data
 if url.endswith('clock_admin_labour'):resp={'ot_day':8,'ot_week':40}
 if url.endswith('clock_fy_productivity'):resp=packet
 if url.endswith('clock_fy_productivity_edit'):
  a=route.request.post_data_json
  if a['p_kind']=='rate':packet['rates'].append(dict(person=a['p_key'],**a['p_value']))
  else:packet['mappings'].append(dict(kind=a['p_kind'],source_key=a['p_key'],target=a['p_value']['target']))
  resp={'ok':True}
 route.fulfill(json=resp,headers={'Access-Control-Allow-Origin':'*'})
with sync_playwright() as pw:
 browser=pw.chromium.launch(channel='chrome')
 page=browser.new_page(viewport={'width':1280,'height':800})
 errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 page.route('**/*',handle)
 page.add_init_script("sessionStorage.apexclock_admin='synthetic'")
 page.goto('http://127.0.0.1:8034/admin.html')
 page.click('[data-tab=productivity]')
 page.wait_for_selector('#fy-content table')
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
 page.click('[data-fy-mode=allocation]')
 page.fill('#fy-search','')
 page.click('[data-fy-action=entry]')
 page.select_option('#fy-map-value','indirect')
 page.click('#fy-map-save')
 page.wait_for_function("document.getElementById('fy-dialog').open === false")
 assert 'indirect' in page.inner_text('#fy-content')
 assert not errors,errors
 print('Productivity browser: reconciliation, effective rate recalculation and manual allocation passed')
 browser.close()
