alter table apexclock.fy_job_budget add column overrides jsonb not null default '{}';

create function public.clock_fy_override(p_code text,p_job text,p_changes jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare err text:=apexclock.admin_err(p_code); k text; v jsonb; a numeric; result jsonb;
begin
 if err is not null then return jsonb_build_object('error',err); end if;
 if jsonb_typeof(p_changes) is distinct from 'object' or length(p_changes::text)>32000
 or not exists(select 1 from apexclock.fy_productivity_source where (kind='orders' and source_key=p_job)
 or (kind='materials' and data->'codes'=jsonb_build_array(p_job) and p_job ~ '^SG-[0-9]+$'))
 then return '{"error":"Invalid job or changes."}'; end if;
 for k,v in select * from jsonb_each(p_changes) loop
  if k not in ('value','revenue') and (length(k)>220 or k !~ '^rate:(tech:[0-9]+|sub:[0-9]+|wiw:.+)$')
   then return '{"error":"Invalid field."}'; end if;
  if v='null'::jsonb then continue; end if;
  if k in ('value','revenue') then
   if jsonb_typeof(v->'note') is distinct from 'string' or v->>'note' !~ '[^[:space:]]' or length(v->>'note')>500 or v - 'note' - 'amount'<>'{}'::jsonb
    then return '{"error":"Enter a note for each manual amount."}'; end if;
   v:=v->'amount';
  end if;
  if jsonb_typeof(v) is distinct from 'number' then return '{"error":"Enter a number."}'; end if;
  a:=v::text::numeric;
  if a<0 or a<>round(a,2) or a>=100000000000 or (k like 'rate:%' and a>=100000)
   then return '{"error":"Invalid amount."}'; end if;
 end loop;
 insert into apexclock.fy_job_budget as b(job,overrides) values(p_job,jsonb_strip_nulls(p_changes))
 on conflict(job) do update set overrides=jsonb_strip_nulls(b.overrides||p_changes)
 returning overrides into result;
 return jsonb_build_object('overrides',result);
end $$;
revoke all on function public.clock_fy_override(text,text,jsonb) from public;
grant execute on function public.clock_fy_override(text,text,jsonb) to anon,authenticated;
