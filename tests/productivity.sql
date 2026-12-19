-- Extends isolated test fixture; no live data or credentials.
\ir ../supabase/migrations/202612190001_clock_fy_productivity.sql
do $$
declare r jsonb;
begin
 assert public.clock_fy_productivity('wrong') ? 'error';
 assert public.clock_fy_productivity_edit('wrong','rate','tech:1','{"effective":"2026-04-01","rate":10,"ot":1.5,"double_ot":2}') ? 'error';
 assert not has_table_privilege('anon','apexclock.fy_productivity_source','select');
 assert not has_table_privilege('authenticated','apexclock.fy_productivity_rate','select');
 insert into apexclock.fy_productivity_source values ('hours','entry1','{"reg":8}');
 insert into apexclock.fy_productivity_source values ('hours','entry1','{"reg":8}') on conflict do nothing;
 assert (select count(*)=1 from apexclock.fy_productivity_source);
 r:=public.clock_fy_productivity_edit('fixture','rate','tech:1','{"effective":"2026-04-01","rate":10,"ot":1.5,"double_ot":2}');
 assert r->>'ok'='true';
 perform public.clock_fy_productivity_edit('fixture','rate','tech:1','{"effective":"2026-05-01","rate":20,"ot":1.5,"double_ot":2}');
 assert (select count(*)=2 from apexclock.fy_productivity_rate);
 assert public.clock_fy_productivity_edit('fixture','entry','missing','{"target":"SG-123"}') ? 'error';
 assert public.clock_fy_productivity_edit('fixture','entry','entry1','{"target":"SG-123"}')->>'ok'='true';
 assert public.clock_fy_productivity_edit('fixture','person','lead','{"target":"tech:999"}') ? 'error';
 assert public.clock_fy_productivity_edit('fixture','person','lead','{"target":"tech:1"}')->>'ok'='true';
 r:=public.clock_fy_productivity('fixture');
 assert r->'source'->'hours'->'entry1'->>'reg'='8';
 assert jsonb_array_length(r->'rates')=2;
 assert jsonb_array_length(r->'mappings')=2;
end $$;
\ir ../supabase/migrations/202612190002_clock_job_budget.sql
do $$ begin
 assert public.clock_fy_budget('wrong','SG-1','{}') ? 'error';
 assert public.clock_fy_budget('fixture','SG-1','{"sheets":[]}') ? 'error';
 assert public.clock_fy_budget('fixture','SG-1','{"sheets":[{"used":true}]}') ? 'ok';
 assert public.clock_fy_budget('fixture','SG-1','{"other":20}') ? 'ok';
 assert public.clock_fy_productivity('fixture')->'budgets'->'SG-1'->'sheet'->'sheets'->0->>'used'='true';
 assert not has_table_privilege('anon','apexclock.fy_job_budget','select');
end $$;
\ir ../supabase/migrations/202612190003_clock_job_overrides.sql
do $$ begin
 insert into apexclock.fy_productivity_source values ('orders','SG-1','{}');
 assert public.clock_fy_override('wrong','SG-1','{"rate:tech:1":42}') ? 'error';
 assert public.clock_fy_override('fixture','SG-1','{"value":{"amount":5,"note":" "}}') ? 'error';
 assert public.clock_fy_override('fixture','SG-1','{"rate:tech:1":-1}') ? 'error';
 assert public.clock_fy_override('fixture','SG-1','{"rate:tech:1":34.25,"revenue":{"amount":100,"note":"Invoice"}}') ? 'overrides';
 assert public.clock_fy_override('fixture','SG-1','{"rate:tech:1":null}')->'overrides'='{"revenue":{"amount":100,"note":"Invoice"}}'::jsonb;
 assert public.clock_fy_productivity('fixture')->'budgets'->'SG-1'->'inputs'->>'other'='20';
end $$;
\ir ../supabase/migrations/202612190005_clock_daily_wiw.sql
do $$ declare rows_in jsonb:='[{"person":"Test","day":"2026-04-02","site":"SG-1","company":"Apex Group","start":"2026-04-02T07:00:00-05:00","end":"2026-04-02T16:00:00-05:00","reg":8,"ot":0,"double":0,"break_min":60,"codes":["SG-1"],"ap":[]}]';
begin
 assert public.clock_import_wiw('wrong',rows_in) ? 'error';
 assert public.clock_import_wiw('fixture',rows_in)->>'added'='1';
 assert public.clock_import_wiw('fixture',rows_in)->>'skipped'='1';
 assert public.clock_import_wiw('fixture',jsonb_set(rows_in,'{0,reg}','18')) ? 'error';
end $$;
alter table apexclock.jobs add column active boolean default true, add column description text,
 add column zoho_id text, add column zoho_name text, add column zoho_total numeric,
 add column calc jsonb, add column stock_value numeric, add column stock_items jsonb,
 add column stock_at timestamptz, add column estimate jsonb;
\ir ../supabase/migrations/202612190006_clock_shared_cost_sheet.sql
do $$ declare s jsonb:='{"file":"new.xlsx","sheets":[{"used":false,"labour_hrs":9},{"used":true,"labour_hrs":28}]}';
begin
 insert into apexclock.jobs(id,name,zoho_number,estimate) values(901,'Shared','SG-1','{"file":"legacy"}'),(902,'Local',null,null);
 assert (select j->'estimate'->'sheets'->0->>'used' from json_array_elements(apexclock.jobs_json(true)) j where j->>'id'='901')='true';
 assert public.clock_admin_save_job_estimate('wrong',901,s)::jsonb ? 'error';
 assert public.clock_admin_save_job_estimate('fixture',901,s)::jsonb ? 'ok';
 assert public.clock_fy_productivity('fixture')->'budgets'->'SG-1'->'sheet'=s;
 assert (select j->'estimate' from jsonb_array_elements(apexclock.jobs_json(true)::jsonb) j where j->>'id'='901')=s;
 assert public.clock_admin_save_job_estimate('fixture',902,s)::jsonb ? 'ok';
 assert (select estimate from apexclock.jobs where id=902)=s;
 assert public.clock_admin_save_job_estimate('fixture',901,null)::jsonb ? 'ok';
 assert (select sheet is null and inputs->>'other'='20' and overrides->'revenue'->>'amount'='100' from apexclock.fy_job_budget where job='SG-1');
 assert (select estimate is null from apexclock.jobs where id=901);
end $$;
\ir ../supabase/migrations/20261219173100_clock_jobs_list.sql
do $$
begin
 assert public.clock_jobs_list('wrong','SG-1',true) ? 'error';
 assert public.clock_jobs_list('fixture','SG-999999',true) ? 'error';
 assert public.clock_jobs_list('fixture','SG-1',true)->>'listed'='true';
 assert public.clock_fy_productivity('fixture')->'budgets'->'SG-1'->>'jobs_listed'='true';
 assert public.clock_jobs_list('fixture','SG-1',false)->>'listed'='false';
 assert (select not jobs_listed and sheet is null and inputs->>'other'='20' and overrides->'revenue'->>'amount'='100'
   from apexclock.fy_job_budget where job='SG-1');
 assert not has_table_privilege('anon','apexclock.fy_job_budget','select');
end $$;
rollback;
