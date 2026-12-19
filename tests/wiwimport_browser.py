# Jobs tab: Refresh hours, When I Work import, and the scheduling labour budget warning.
from playwright.sync_api import sync_playwright
import openpyxl,datetime,io,json
today=datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=-5))).date().isoformat()
def h(person,site,day,reg,ot=0):return dict(person=person,site=site,day=day,reg=reg,ot=ot,double=0,company='Apex Group',codes=['SG-1'],ap=[],break_min=60,start=day+'T07:00:00-05:00',end=day+'T16:00:00-05:00')
packet={'source':{'orders':{'SG-1':dict(status='confirmed',name='Alpha',day='2026-05-01',value=1000)},'hours':{'a':h('Lead','SG-1 site','2026-11-05',8,1)}},'mappings':[],'rates':[]}
job={'id':9,'name':"Will's house",'active':True,'zoho_number':'SG-1','zoho_name':'SG-1 · Alpha','estimate':{'sheets':[{'used':True,'labour':600,'labour_hrs':20,'total':1000}]}}
data={'techs':[{'id':1,'name':'Lead','active':True,'rate':40}],'subs':[{'id':2,'name':'Sub One','active':True,'rate':18}],'jobs':[job],
 'tech_time':[{'id':1,'tech_id':1,'job_id':9,'job':"Will's house",'job_so':'SG-1','start_at':'2026-11-07T07:00:00-05:00','end_at':'2026-11-07T16:00:00-05:00','break_min':60}],'punches':[],'shifts':[],'open_tech_time':[],'events':[]}
calls=[];imported=[]
def handle(route):
 url=route.request.url
 if url.startswith('http://127.0.0.1:'):return route.continue_()
 resp={}
 fn=url.rsplit('/',1)[-1];calls.append(fn)
 if fn in('clock_office_sheet','clock_admin_data'):resp=data
 if fn=='clock_admin_labour':resp={'ot_day':0,'ot_week':45,'tech_reg':20}
 if fn=='clock_fy_productivity':resp=packet
 if fn=='clock_plan_templates':resp=[]
 if fn=='clock_wiw_import':
  args=route.request.post_data_json;imported.append(args)
  for r in args['p_rows']:packet['source']['hours'][r['key']]={k:v for k,v in r.items() if k!='key'}
  resp=dict(ok=True,added=len(args['p_rows']),updated=0,removed=0,latest=args['p_to'])
 route.fulfill(json=resp,headers={'Access-Control-Allow-Origin':'*'})
# a When I Work Timesheets export: one tab per schedule
wb=openpyxl.Workbook();ws=wb.active;ws.title='Apex Group'
ws.append(['First Name','Last Name','Date','Start Time','End Time','Job Site','Regular','OT','Double OT','Unpaid Breaks'])
ws.append(['Marcel','May',datetime.datetime(2026,12,18),datetime.datetime(2026,12,18,6,29,59),datetime.datetime(2026,12,18,16,41),'SG-1 site',8,1.2,0,60])
ws.append(['Sam','Shaw',datetime.datetime(2026,12,18),datetime.datetime(2026,12,18,7,0),datetime.datetime(2026,12,18,11,0),'SG-1 site',4,0,0,0])
wb.create_sheet('Totals').append(['Total',13.2])
buf=io.BytesIO();wb.save(buf)
with sync_playwright() as pw:
 browser=pw.chromium.launch()
 page=browser.new_page(viewport={'width':1280,'height':900})
 errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 page.route('**/*',handle)
 page.add_init_script("sessionStorage.apexclock_admin='synthetic'")
 page.goto('http://127.0.0.1:8034/admin.html')
 page.click('[data-tab=match]');page.select_option('#jh-period','all')
 page.wait_for_selector('#jh-list tr.click')
 assert '17.0 h' in page.inner_text('#jh-list'),page.inner_text('#jh-list')
 assert 'Hours counted at' in page.inner_text('#jh-upd')
 n=calls.count('clock_fy_productivity')
 page.click('#jh-refresh');page.wait_for_function("!document.querySelector('#jh-refresh').disabled")
 assert calls.count('clock_fy_productivity')==n+1,'refresh re-reads When I Work hours'
 page.once('dialog',lambda d:(d.message.startswith('Import 2 When I Work entries') or print('DIALOG',d.message)) and d.accept())
 page.set_input_files('#jh-wiw-file',files=[dict(name='Timesheets.xlsx',mimeType='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer=buf.getvalue())])
 page.wait_for_function("document.querySelector('#jh-wiw').textContent.includes('Import When')&&!document.querySelector('#jh-wiw').disabled")
 assert imported,errors
 a=imported[0];rows=a['p_rows']
 assert a['p_from']==a['p_to']=='2026-12-18' and len(rows)==2,a
 assert rows[0]['start']=='2026-12-18T06:29:59-05:00' and rows[0]['codes']==['SG-1'] and len(rows[0]['key'])==64
 page.wait_for_selector('#jh-list tr.click')
 assert '30.2 h' in page.inner_text('#jh-list'),page.inner_text('#jh-list')  # 17 + 9.2 + 4
 page.screenshot(path='/tmp/jobs-refresh.png')
 # scheduling: 30.2 h worked already passes the 20 h cost sheet hours; labour total $600
 page.click('[data-tab=sched]');page.wait_for_timeout(600)
 page.evaluate("openShift(null,{job:9,tech:1,sub:2})")
 page.wait_for_selector('#ds-budget:not(.hidden)')
 t=page.inner_text('#ds-budget')
 assert 'Over the cost sheet labour hours and labour total' in t and 'Labour total: $600 estimated' in t,t
 page.screenshot(path='/tmp/shift-budget.png')
 assert not errors,errors
 print('Jobs tab refresh, When I Work import and labour total warning passed')
 browser.close()
