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
rollback;
