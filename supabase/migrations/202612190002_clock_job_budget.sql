create table apexclock.fy_job_budget (
 job text primary key check(job ~ '^(SG-[0-9]+|job:[0-9]+)$'),
 sheet jsonb,
 inputs jsonb not null default '{}'
);
alter table apexclock.fy_job_budget enable row level security;
revoke all on apexclock.fy_job_budget from public,anon,authenticated;

create function public.clock_fy_budget(p_code text,p_job text,p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare err text:=apexclock.admin_err(p_code); k text;
begin
 if err is not null then return jsonb_build_object('error',err); end if;
 if p_data ? 'sheets' then
  if jsonb_typeof(p_data->'sheets') is distinct from 'array' or length(p_data::text)>500000
   or not exists (select from jsonb_array_elements(p_data->'sheets') x where x->'used'='true'::jsonb)
   then return '{"error":"Select a valid cost sheet."}'; end if;
  insert into apexclock.fy_job_budget(job,sheet) values(p_job,p_data)
  on conflict(job) do update set sheet=excluded.sheet;
 elsif jsonb_typeof(p_data)='object' then
  for k in select jsonb_object_keys(p_data) loop
   if k not in ('materials','other','consumables','progress') or jsonb_typeof(p_data->k) not in ('number','null')
     or (p_data->>k)::numeric<0 or (k='progress' and (p_data->>k)::numeric>100)
    then return '{"error":"Invalid job cost or progress."}'; end if;
  end loop;
  insert into apexclock.fy_job_budget(job,inputs) values(p_job,p_data)
  on conflict(job) do update set inputs=excluded.inputs;
 else return '{"error":"Missing values"}'; end if;
 return '{"ok":true}';
end $$;
revoke all on function public.clock_fy_budget(text,text,jsonb) from public;
grant execute on function public.clock_fy_budget(text,text,jsonb) to anon,authenticated;
create or replace function public.clock_fy_productivity(p_code text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare err text:=apexclock.admin_err(p_code);
begin
 if err is not null then return jsonb_build_object('error',err); end if;
 return jsonb_build_object(
 'budgets',coalesce((select jsonb_object_agg(job,to_jsonb(b)) from apexclock.fy_job_budget b),'{}'::jsonb),
 'source',coalesce((select jsonb_object_agg(kind,items) from
 (select kind,jsonb_object_agg(source_key,data) items from apexclock.fy_productivity_source group by kind) s),'{}'::jsonb),
 'mappings',coalesce((select jsonb_agg(to_jsonb(m)) from apexclock.fy_productivity_mapping m),'[]'::jsonb),
 'rates',coalesce((select jsonb_agg(to_jsonb(r) order by effective) from apexclock.fy_productivity_rate r),'[]'::jsonb));
end $$;
