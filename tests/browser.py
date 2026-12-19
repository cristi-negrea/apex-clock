from playwright.sync_api import sync_playwright
from datetime import datetime,timezone,timedelta

day=str(datetime.now(timezone(timedelta(hours=-5))).date())
def hour(h):return day+'T%02d:00:00-05:00'%h
t=dict(id=1,name='Alex Example',active=True,has_pin=True)
s=dict(t,id=2,name='Jamie Test')
job=dict(id=3,name='Warehouse',active=True,stock_items=[])
shift=dict(id=10,revision=1,confirmed=0,site="123 Demo Road",starts_at=hour(7),ends_at=hour(16),tech_id=1,job_id=3,job=job['name'],tech=t['name'],sub_ids=[2],subs=[s['name']],published=True,break_min=60)
entry=dict(id=10,tech_id=1,start_at=hour(7),end_at=hour(16),job_id=3,job=job['name'],break_min=60)
punches=[dict(id=i,tech_id=1,sub_id=2,kind=k,at=hour(h),break_min=b) for i,k,h,b in [(1,'in',7,0),(2,'out',16,60)]]
data=dict(techs=[t],subs=[s],shifts=[shift],punches=punches,tech_time=[entry],open_tech_time=[],events=[],jobs=[job])
who='tech'
def handle(route):
 url=route.request.url
 if url.startswith('http://127.0.0.1:'):return route.continue_()
 resp={}
 if url.endswith('clock_plan_templates'):resp=[]
 if url.endswith('clock_staff_history'):resp=dict(data,entries=[entry],requests=[],labour=dict(ot_week=45,ot_day=0))
 if url.endswith('clock_mobile_sheet'):resp=dict(data,**(t if who=='tech' else s),kind=who,entries=[entry],requests=[],crew=[s],tech_names={'1':t['name']})
 if url.endswith('clock_admin_data') or url.endswith('clock_office_sheet'):resp=data
 if url.endswith('clock_review'):
  args=route.request.post_data_json
  data['events'].insert(0,dict(id=1,role=args['p_kind'],person=args['p_person'],workday=args['p_day'],action=args['p_action'],stamp=hour(9)))
 if url.endswith(('clock_staff_event','clock_submit_event')):resp=dict(at=hour(16),since=hour(7),daily_break=60,name='Alex',job='Warehouse',tech='Alex')
 route.fulfill(json=resp,headers={'Access-Control-Allow-Origin':'*'})
with sync_playwright() as p:
 browser=p.chromium.launch(channel='chrome')
 page=browser.new_page(viewport={'width':390,'height':844})
 page.set_default_timeout(6000)
 page.route('**/*',handle)
 errors=[]
 page.on('pageerror',lambda e:(print('ERROR',e),errors.append(e)))
 page.add_init_script("localStorage.apexclock_token='test';sessionStorage.apexclock_admin='fake'")
 for who in ['tech','sub']:
  page.goto('http://127.0.0.1:8034/index.html')
  page.click('[data-tab=hours]')
  print(who,page.inner_text('#week-total'),page.evaluate("document.documentElement.scrollWidth"))
  assert '8h 00m' in page.inner_text('#week-total')
  if who=='tech':
   page.click('[data-range=month]')
   assert page.locator('.daily').count()==int(day[-2:])
   assert page.locator('.daily').first.locator('[data-request]').get_attribute('data-request')==day
   assert page.locator('.daily').last.locator('[data-request]').get_attribute('data-request')==day[:-2]+'01'
   assert '8h 00m' in page.inner_text('#week-total')
   assert 'Regular' in page.inner_text('#week-total') and 'Overtime' in page.inner_text('#week-total')
   page.click('[data-week="-1"]')
   page.wait_for_selector('#week-total:has-text("Regular")')
   page.click('[data-week="1"]')
   page.click('[data-range=week]')
   assert page.locator('.daily').count()==7
  else:
   assert page.locator('[data-range=month]').is_visible()
  page.locator('.daily').filter(has_text='8h 00m').first.locator('summary').click()
  assert page.evaluate('document.documentElement.scrollWidth')<=390
  page.once('dialog',lambda d:d.accept('Please review my start'))
  with page.expect_request('**/clock_staff_event') as req:
   page.locator('.daily[open] .request').click()
  assert req.value.post_data_json['p_action']=='request'
  page.wait_for_selector('.daily[open]',state='hidden')
  page.click('[data-week="-1"]')
  page.click('[data-tab=clock]')
  if who=='tech':
   entry['end_at']=None;page.reload();page.wait_for_selector('#elapsed');page.click('[data-act=show-end]');page.click('#btn-end');page.wait_for_selector('#s-done');entry['end_at']=hour(16)
 page.set_viewport_size({'width':1360,'height':850})
 data['jobs'].extend([
  dict(id=81,name='Closed stock',active=False,stock_items=[dict(name='Leftover',qty=1,value=123)]),
  dict(id=82,name='Old order',active=False,stock_items=[dict(name='Historical',qty=0,value=3661.27)]),
  dict(id=83,name='Empty job',active=True,stock_items=[dict(name='Empty',qty='0',value=88)]),
  dict(id=84,name='Mixed job',active=True,stock_value=999,stock_items=[dict(name='In warehouse',qty='2',value=80.25),dict(name='On shelf',qty=1,value='20.10'),dict(name='Consumed',qty=0,value=898.65)]),
  dict(id=85,name='Unpriced job',active=True,stock_items=[dict(name='Pending cost',qty=1,value=None)]),
  dict(id=86,name='Inactive scheduled',active=False,stock_items=[])
 ])
 data['shifts'].extend([
  dict(shift,id=11,job_id=84,job='Mixed job'),
  dict(shift,id=12,job_id=86,job='Inactive scheduled')
 ])
 page.goto('http://127.0.0.1:8034/admin.html')
 page.wait_for_selector('#now-kpis .kpi')
 ready=page.inner_text('#now-ready')
 assert page.locator('#now-ready [data-schedjob]').count()==2,ready
 assert all(s in ready for s in ('Mixed job','In warehouse','On shelf','$100.35','Unpriced job','Review')),ready
 assert all(s not in ready for s in ('Closed stock','Old order','Empty job','Consumed','Inactive scheduled')),ready
 today_ids=set(page.locator('#now-ready [data-jobopen],#now-jobs [data-jobopen]').evaluate_all('(nodes)=>nodes.map(n=>n.dataset.jobopen)'))
 page.click('[data-tab=match]')
 page.wait_for_selector('[data-active-row]')
 jobs_ids=page.locator('[data-active-row]').evaluate_all('(rows)=>rows.map(r=>r.dataset.jobId)')
 assert set(jobs_ids)=={'3','84','85','86'},jobs_ids
 assert today_ids.issubset(set(jobs_ids)),(today_ids,jobs_ids)
 assert page.locator('[data-active-row][data-job-id="84"]').count()==1
 reasons=page.inner_text('#jh-list')
 assert all(x in reasons for x in ('Scheduled','In stock')) and 'Empty job' not in reasons and 'Closed stock' not in reasons
 data['shifts'][:]=[shift]
 del data['jobs'][1:]
 page.click('[data-tab=sheets]')
 page.wait_for_selector('tr[data-openperson]')
 print(page.inner_text('#sheet-body')[:220])
 page.click('tr[data-openperson="tech:1"]')
 page.locator('#sheet-body [data-ttedit]').first.click()
 page.keyboard.press('Escape')
 page.click('[data-decision=approve]')
 page.wait_for_selector('button:has-text("Approved")')
 page.locator('#sheet-body [data-ttedit]').first.click()
 page.fill('#dt-reason','Time checked')
 page.click('#dt-save')
 page.wait_for_selector('button:has-text("Approve attendance")')
 assert not page.locator('[data-decision=approve]').is_disabled()
 page.click('button[data-openperson="sub:2"]')
 page.click('#sheet-body [data-edit="1"]')
 page.keyboard.press('Escape')
 page.click('[data-backlist]')
 entry['end_at']=None
 page.click('[data-weekmove="0"]')
 page.wait_for_selector('tr[data-openperson="tech:1"] .other')
 page.click('tr[data-openperson="tech:1"]')
 assert page.locator('[data-decision=approve]').is_disabled()
 entry['end_at']=hour(16)
 for tab in ['sched','now','people','reports','sheets']:
  page.click('[data-tab='+tab+']')
  page.wait_for_timeout(140)
 assert not errors
 page.select_option('#period-choice',day[:7])
 page.wait_for_selector('#weekly-return')
 page.check('#show-plan')
 page.wait_for_selector('#sheet-body .muted:has-text("Scheduled")')
 page.select_option('#period-choice','week')
 page.wait_for_selector('[data-decision=approve]')
 data['jobs'].append(dict(id=99,name='Active only',active=True,stock_items=[]))
 page.click('[data-tab=match]')
 page.wait_for_selector('#jh-list')
 assert page.locator('[data-active-row]:has-text("Active only")').count()==0
 data['jobs'].pop()
 assert not errors
 print('smoke passed')
 import openpyxl,csv
 t.update(rate=40)
 s.update(rate=20)
 job.update(zoho_total=10574,stock_value=100,calc=dict(pct=50),estimate=dict(sheets=[dict(used=True,labour=600,labour_hrs=20,total=10574.05)]))
 page.click('[data-tab=reports]')
 page.click('#runJobs')
 page.wait_for_selector('#performanceOut tbody tr')
 assert '75%' in page.inner_text('#performanceOut')
 page.select_option('#jobScope',label='SO mismatch')
 assert page.locator('#performanceOut tbody tr').count()==3
 for button in ['jobExcel','jobCSV']:
  with page.expect_download() as save:
   page.click('#'+button)
  with open(save.value.path(),'rb') as f:
   if button=='jobExcel':
    table=list(openpyxl.load_workbook(f).active.values)
    assert table[1][5:9]==(16,480,16,480),table
    assert table[1][13:15]==(32,960) and table[1][20]==-0.05,table
    assert table[1][23:28]==(10574,10574.05,100,'Zoho SO','Zoho stock'),table
    assert table[1][28:31]==(round(100*(10574-580)/10574,2),round(100*(10574-1060)/10574,2),'Yes')
   else:
    assert len(list(csv.reader(f.read().decode('utf-8-sig').splitlines())))==4
 page.select_option('#jobScope',label='Forecast over budget')
 assert 'Over budget' in page.inner_text('#performanceOut')
 job['calc'].update(value=800,materials=120)
 page.click('#runJobs')
 page.wait_for_selector('#performanceOut:has-text("Manual")')
 page.select_option('#jobScope',label='Projected loss')
 assert '-$280.00' in page.inner_text('#performanceOut')
 page.select_option('#jobScope',label='SO mismatch')
 assert '$10,574.05' in page.inner_text('#performanceOut')
 page.select_option('#jobCrew',value='sub:2')
 assert page.locator('#performanceOut tbody tr').count()==2
 page.evaluate("document.body.classList.add('printJobs')")
 assert page.pdf(landscape=True).startswith(b'%PDF')
 page.click('#showSchedule')
 page.wait_for_selector('#cadence')
 assert not errors
 print('Job performance, schedule and exports passed')
 page.click('[data-tab=sched]')
 page.wait_for_selector('#planning summary')
 page.select_option('#sched-span','month')
 page.wait_for_selector('.mchip[draggable=true]')
 assert page.evaluate("planConflicts([SCHED.shifts[0],{...SCHED.shifts[0],tech_id:3,id:11}],[]).size")==2
 assert page.evaluate("planConflicts([SCHED.shifts[0],{...SCHED.shifts[0],id:11,starts_at:SCHED.shifts[0].ends_at,ends_at:new Date(Date.parse(SCHED.shifts[0].ends_at)+3600000).toISOString()}],[]).size")==0
 with page.expect_request('**/clock_plan_save') as req:
  page.evaluate("""()=>{
    const from=document.querySelector('.mchip'),to=[...document.querySelectorAll('td[data-mday]')].find(x=>!x.contains(from));
    const dataTransfer=new DataTransfer();
    for(const [target,type] of [[from,'dragstart'],[to,'dragover'],[to,'drop']])target.dispatchEvent(new DragEvent(type,{bubbles:true,dataTransfer}));
  }""")
 assert req.value.post_data_json['p_rows'][0]['p_id']==10
 page.evaluate("openShift(null,{job:3,tech:1,sub:2})")
 page.fill('#series','3')
 page.fill('#ds-site','Demo address')
 page.once('dialog',lambda d:d.accept())
 with page.expect_request('**/clock_plan_save') as req:
  page.click('#ds-save')
 rows=req.value.post_data_json['p_rows']
 assert len(rows)==3 and rows[0]['p_subs']==[2] and rows[2]['site']=='Demo address',rows
 who='tech'
 entry['end_at']=None
 page.set_viewport_size({'width':390,'height':844})
 page.goto('http://127.0.0.1:8034/')
 page.wait_for_selector('#elapsed')
 page.click('[data-act=show-switch]')
 page.uncheck('#moveCrew input')
 assert page.evaluate('switchSelection().p_follow')==[]
 page.fill('#switch-newjob','Synthetic move')
 with page.expect_request('**/clock_submit_event') as event:
  page.click('#btn-switch')
 payload=event.value.post_data_json['p_payload']
 assert payload['seen']==[2] and payload['follow']==[] and payload['entry']==10,payload
 page.wait_for_selector('#s-done')
 page.reload()
 page.wait_for_selector('#elapsed')
 page.click('[data-tab=sched]')
 assert 'destination=123%20Demo%20Road' in page.get_attribute('#sched-list a','href')
 with page.expect_request('**/clock_staff_plan') as req:
  page.click('[data-confirmshift]')
 assert req.value.post_data_json['p_action']=='confirm'
 page.click('#availability summary')
 page.fill('#planFrom','2030-10-15T07:00')
 page.fill('#planTo','2030-10-15T16:00')
 page.click('#planForm button')
 page.wait_for_selector('#planMessage:has-text("Sent")')
 assert page.evaluate('document.documentElement.scrollWidth')<=390
 assert not errors
 print('Scheduling, recurring crew, drag, switch, directions and request checks passed')
 entry['end_at']=hour(16)
 who='tech'
 page.set_viewport_size({'width':390,'height':844})
 page.goto('http://127.0.0.1:8034/')
 page.wait_for_selector('#me-name')
 page.evaluate("navigator.serviceWorker.ready.then(()=>true)")
 page.wait_for_function("!!navigator.serviceWorker.controller")
 page.context.set_offline(True)
 page.unroute('**/*',handle)
 page.route('https://**/*',lambda route:route.abort())
 page.reload()
 page.wait_for_selector('#retryClock')
 page.click('[data-tab=sched]')
 assert 'Warehouse' in page.inner_text('#sched-list')
 page.click('[data-tab=clock]')
 page.click('#v-clock [data-job="3"]')
 page.click('#btn-start')
 page.wait_for_selector('#s-done')
 assert 'Pending sync' in page.inner_text('#s-done')
 page.reload()
 page.wait_for_selector('#elapsed')
 pending=page.evaluate("JSON.parse(localStorage[Object.keys(localStorage).find(k=>k.startsWith('apex.op.'))])")
 assert pending['data']['action']=='start'
 page.click('[data-act=show-switch]')
 page.fill('#switch-newjob','Second site')
 page.uncheck('#moveCrew input')
 page.click('#btn-switch')
 page.wait_for_selector('#s-done')
 page.reload()
 page.wait_for_selector('#elapsed')
 assert 'Second site' in page.inner_text('#tech-status')
 assert '2 pending sync' in page.inner_text('#mobileStatus')
 assert '8h 00m' in page.inner_text('#week-total')
 assert page.evaluate("caches.keys().then(async names=>(await (await caches.open(names.find(n=>n.startsWith('apex-staff-')))).keys()).map(q=>new URL(q.url).pathname))").count('/planning.js')==1
 sent=[]
 def online(route):
  if route.request.url.endswith('clock_submit_event') and route.request.method=='POST':
   sent.append(route.request.post_data_json)
   return route.fulfill(json=dict(pending=True,at=sent[-1]['p_at']),headers={'Access-Control-Allow-Origin':'*'})
  handle(route)
 page.route('**/*',online)
 page.context.set_offline(False)
 page.wait_for_function("document.querySelector('#mobileStatus').textContent.includes('office review')")
 assert len(sent)==2 and sent[0]['p_operation']==pending['id'] and sent[0]['p_at']==pending['at'] and sent[0]['p_delayed']
 assert not errors
 assert sent[1]['p_payload']['follow']==[] and sent[1]['p_payload']['seen']==[2] and sent[1]['p_delayed']
 assert sent[1]['p_payload']['entry']==pending['id']
 assert sent[1]['p_operation']!=sent[0]['p_operation']
 print('Offline shell, schedule, punch, reload, timestamp and sync passed')
 data['pending_ids']=[]
 page.reload()
 page.wait_for_selector('#me-name')
 assert page.evaluate("!Object.keys(localStorage).some(k=>k.startsWith('apex.op.'))")
 assert len(sent)==2
 page.click('[data-act=menu]')
 page.check('[data-alert=schedule]')
 assert 'Warehouse' in page.inner_text('#staffAlerts')
 page.click('#menu .big.alt')
 assert not errors
 print('Office resolution cleared pending badge without a second submission')
 # A lost response must retry the exact original operation, never create a second punch.
 page.unroute('**/*',online)
 attempts=[]
 def lost(route):
  if route.request.url.endswith('clock_submit_event') and route.request.method=='POST':
   args=route.request.post_data_json
   attempts.append(args)
   if len(attempts)==1:return route.abort('failed')
   return route.fulfill(json=dict(at=args['p_at'],job='Warehouse'),headers={'Access-Control-Allow-Origin':'*'})
  handle(route)
 page.route('**/*',lost)
 page.click('#v-clock [data-job="3"]')
 page.click('#btn-start')
 page.wait_for_selector('#s-done')
 assert 'Pending sync' in page.inner_text('#s-done')
 assert len(attempts)==1
 who='sub'
 page.reload()
 page.wait_for_selector('#me-name')
 assert 'Jamie' in page.inner_text('#me-name')
 assert len(attempts)==1 and page.inner_text('#mobileStatus')==''
 who='tech'
 page.reload()
 page.wait_for_selector('#me-name')
 assert len(attempts)==2 and attempts[0]['p_operation']==attempts[1]['p_operation']
 assert attempts[0]['p_at']==attempts[1]['p_at'] and attempts[1]['p_delayed']
 assert page.evaluate("!Object.keys(localStorage).some(k=>k.startsWith('apex.op.'))")
 assert not page.locator('#deviceAlerts').is_checked()
 assert not errors
 print('Lost response, original timestamp, device opt-in and shared-device isolation passed')
 page.unroute('**/*',lost)
 page.route('**/*',handle)
 data['events'].insert(0,dict(id=90,role='tech',person=1,workday=day,action='request',stamp=hour(10),detail='Offline switch · Crew #2 stays'))
 page.set_viewport_size({'width':1360,'height':850})
 page.goto('http://127.0.0.1:8034/admin.html')
 page.wait_for_selector('[data-review="tech:1"]')
 page.click('#t-now summary:has-text("In-app alerts")')
 assert page.input_value('#budgetAlert')=='0' and not page.is_checked('#officeRequests')
 page.check('#officeRequests')
 page.select_option('#budgetAlert',value='75')
 page.wait_for_selector('#officeAlerts:has-text("Warehouse")')
 assert 'open requests' in page.inner_text('#officeAlerts')
 page.locator('[data-review="tech:1"]').first.click()
 page.wait_for_selector('[data-decision="resolve"]')
 assert 'Crew #2 stays' in page.inner_text('#sheet-body')
 assert page.locator('[data-decision=approve]').is_disabled()
 assert not errors
 print('Budget, office request settings, review details and approval hold passed')
