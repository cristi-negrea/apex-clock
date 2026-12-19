from playwright.sync_api import sync_playwright
def h(person,site,day,reg,ot=0,**k):return dict(person=person,site=site,day=day,reg=reg,ot=ot,double=0,company='Apex Group',codes=[c for c in ['SG-1','SG-2'] if c in site],ap=[],break_min=60,start=day+'T07:00:00-05:00',end=day+'T16:00:00-05:00',**k)
today=__import__('datetime').date.today().isoformat()
packet={'source':{'orders':{'SG-1':dict(status='confirmed',name='Alpha',day='2026-05-01',value=1000),'SG-2':dict(status='confirmed',name='Beta Ltd',day='2026-05-01',value=500)},
 'hours':{'a':h('Lead','SG-1 site','2026-11-05',8,1),'c':h('Zed Person','SG-2 house','2026-11-06',5)}},'mappings':[],'rates':[]}
data={'techs':[{'id':1,'name':'Lead','active':True}],'subs':[],'jobs':[{'id':9,'name':"Will's house",'active':True,'zoho_number':'SG-1','zoho_name':'SG-1 · Alpha'}],
 'tech_time':[{'id':1,'tech_id':1,'job_id':9,'job':"Will's house",'job_so':'SG-1','start_at':'2026-11-07T07:00:00-05:00','end_at':'2026-11-07T16:00:00-05:00','break_min':60}],'punches':[],'shifts':[],'open_tech_time':[],'events':[]}
def handle(route):
 url=route.request.url
 if url.startswith('http://127.0.0.1:'):return route.continue_()
 resp={}
 if url.endswith(('clock_office_sheet','clock_admin_data')):resp=data
 if url.endswith('clock_admin_labour'):resp={'ot_day':0,'ot_week':45,'tech_reg':20}
 if url.endswith('clock_fy_productivity'):resp=packet
 route.fulfill(json=resp,headers={'Access-Control-Allow-Origin':'*'})
with sync_playwright() as pw:
 try:browser=pw.chromium.launch(channel='chrome')
 except Exception:browser=pw.chromium.launch()
 page=browser.new_page(viewport={'width':1280,'height':900})
 errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 page.route('**/*',handle)
 page.add_init_script("sessionStorage.apexclock_admin='synthetic'")
 page.goto('http://127.0.0.1:8034/admin.html')
 page.click('[data-tab=match]')
 page.select_option('#jh-period','all')
 page.wait_for_selector('#jh-list tr.click')
 text=page.inner_text('#jh-list')
 assert 'SG-2 · Beta Ltd' in text and "Will's house" in text,text
 assert '9.0 h When I Work' in text and 'When I Work' in text
 assert '22.0 h' in text  # 9 WIW + 8 live on SG-1, 5 WIW on SG-2
 page.screenshot(path='/tmp/jobs-tab.png',full_page=True)
 page.click('#jh-list tr.click >> nth=1')
 page.wait_for_selector('#jd-back')
 assert 'Zed Person' in page.inner_text('#jh-detail')
 assert not errors,errors
 print('Jobs tab: When I Work hours shown per job, with live Apex Clock hours')
 browser.close()
