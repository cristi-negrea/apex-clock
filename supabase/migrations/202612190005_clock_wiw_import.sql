-- Jobs tab: import a When I Work timesheet export (FY only) into the Productivity ledger.
-- The export is the source of truth for the days it covers: matching entries are refreshed,
-- new ones added, and entries for those days and companies that are no longer in the export are removed
-- (unless the office has mapped that single entry by hand).
create function public.clock_wiw_import(p_code text,p_rows jsonb,p_from date,p_to date) returns jsonb
language plpgsql security definer set search_path='' as $$
declare err text:=apexclock.admin_err(p_code); r jsonb; k text; added int:=0; updated int:=0; removed int:=0; seen text[]:='{}'; companies text[];
begin
 if err is not null then return jsonb_build_object('error',err); end if;
 if jsonb_typeof(p_rows)<>'array' or jsonb_array_length(p_rows)=0 then return '{"error":"No timesheet rows found."}'; end if;
 if jsonb_array_length(p_rows)>20000 then return '{"error":"Too many rows in one upload."}'; end if;
 if p_from is null or p_to is null or p_from>p_to or p_from<date '2026-04-01' or p_to>date '2027-03-31' then return '{"error":"Dates must be within the financial year (1 Apr 2026 – 31 Mar 2027)."}'; end if;
 select array_agg(distinct x->>'company') into companies from jsonb_array_elements(p_rows) x;
 for r in select * from jsonb_array_elements(p_rows) loop
  if coalesce(r->>'person','')='' or (r->>'day') is null or (r->>'day')::date not between p_from and p_to
   or coalesce(r->>'company','')='' or coalesce(r->>'key','') !~ '^[0-9a-f]{64}$' then
   return jsonb_build_object('error','Bad row: '||left(r::text,200)); end if;
  -- same person, company, site, day and times (to the second) = same entry, whatever key it was stored under
  select s.source_key into k from apexclock.fy_productivity_source s
   where s.kind='hours' and lower(s.data->>'person')=lower(r->>'person') and s.data->>'company'=r->>'company'
     and s.data->>'day'=r->>'day' and coalesce(s.data->>'site','')=coalesce(r->>'site','')
     and date_trunc('second',(s.data->>'start')::timestamptz) is not distinct from date_trunc('second',(r->>'start')::timestamptz)
     and date_trunc('second',(s.data->>'end')::timestamptz) is not distinct from date_trunc('second',(r->>'end')::timestamptz)
     and not (s.source_key=any(seen))
   limit 1;
  if k is null then
   k:=r->>'key';
   if k=any(seen) then continue; end if;
   insert into apexclock.fy_productivity_source(kind,source_key,data) values('hours',k,r-'key')
   on conflict(kind,source_key) do update set data=excluded.data;
   added:=added+1;
  else
   update apexclock.fy_productivity_source s set data=(r-'key')||jsonb_strip_nulls(jsonb_build_object('priorJob',s.data->'priorJob'))
    where s.kind='hours' and s.source_key=k and s.data is distinct from (r-'key')||jsonb_strip_nulls(jsonb_build_object('priorJob',s.data->'priorJob'));
   if found then updated:=updated+1; end if;
  end if;
  seen:=seen||k;
 end loop;
 delete from apexclock.fy_productivity_source s
  where s.kind='hours' and (s.data->>'day')::date between p_from and p_to and s.data->>'company'=any(companies)
    and not (s.source_key=any(seen))
    and not exists(select 1 from apexclock.fy_productivity_mapping m where m.kind='entry' and m.source_key=s.source_key);
 get diagnostics removed=row_count;
 -- overlapping entries for one person on one day need review (same rule as the original import)
 update apexclock.fy_productivity_source s set data=jsonb_set(s.data,'{conflict}',to_jsonb(c.conflict))
  from (select a.source_key, coalesce((a.data->>'invalid')::boolean,false) or exists(
          select 1 from apexclock.fy_productivity_source b where b.kind='hours' and b.source_key<>a.source_key
           and lower(b.data->>'person')=lower(a.data->>'person') and b.data->>'day'=a.data->>'day'
           and not coalesce((b.data->>'invalid')::boolean,false)
           and (a.data->>'start')::timestamptz<(b.data->>'end')::timestamptz and (b.data->>'start')::timestamptz<(a.data->>'end')::timestamptz) conflict
        from apexclock.fy_productivity_source a
        where a.kind='hours' and (a.data->>'day')::date between p_from and p_to) c
  where s.kind='hours' and s.source_key=c.source_key and (s.data->>'conflict')::boolean is distinct from c.conflict;
 return jsonb_build_object('ok',true,'added',added,'updated',updated,'removed',removed,
  'latest',(select max(data->>'day') from apexclock.fy_productivity_source where kind='hours'));
end $$;
revoke all on function public.clock_wiw_import(text,jsonb,date,date) from public;
grant execute on function public.clock_wiw_import(text,jsonb,date,date) to anon,authenticated;
