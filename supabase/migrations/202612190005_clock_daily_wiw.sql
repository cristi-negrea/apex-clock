-- Only the private job ledger is written. Existing hours are never replaced.
create function public.clock_import_wiw(p_code text,p_rows jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare err text:=apexclock.admin_err(p_code); r jsonb; added integer:=0; n integer; d date; a timestamptz; b timestamptz; person_name text;
begin
 if err is not null then return jsonb_build_object('error',err); end if;
 if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows)>2000 then return '{"error":"Choose up to 2000 entries."}'; end if;
 perform pg_advisory_xact_lock(hashtext('apexclock.daily_wiw'));
 for r in select * from jsonb_array_elements(p_rows) loop
  if not (r ?& array['day','person','site','start','end','company','reg','ot','double','break_min','codes','ap'])
   or jsonb_strip_nulls(r)<>r or r->>'company'<>'Apex Group' or jsonb_typeof(r->'codes')<>'array' or jsonb_typeof(r->'ap')<>'array'
   or length(r::text)>4000 or exists(select 1 from jsonb_each(r) e where e.key in ('reg','ot','double','break_min') and jsonb_typeof(e.value)<>'number')
   then raise exception 'Invalid timesheet row.' using errcode='P0001'; end if;
  person_name:=lower(regexp_replace(trim(r->>'person'),'[[:space:]]+',' ','g'));
  d:=(r->>'day')::date;a:=(r->>'start')::timestamptz;b:=(r->>'end')::timestamptz;
  if person_name='' or d not between '2026-04-01' and least('2027-03-31'::date,(now() at time zone 'America/Cayman')::date)
   or d<>(a at time zone 'America/Cayman')::date or b<=a or b>now() or b-a>interval '24 hours'
   or least((r->>'reg')::numeric,(r->>'ot')::numeric,(r->>'double')::numeric,(r->>'break_min')::numeric)<0
   or abs(extract(epoch from b-a)/3600-(r->>'reg')::numeric-(r->>'ot')::numeric-(r->>'double')::numeric-(r->>'break_min')::numeric/60)>0.05
   then raise exception 'Check dates, hours and breaks. Only completed shifts can be imported.' using errcode='P0001'; end if;
  if exists(select from apexclock.fy_productivity_source x where x.kind='hours'
   and lower(regexp_replace(trim(x.data->>'person'),'[[:space:]]+',' ','g'))=person_name
   and (x.data->>'start')::timestamptz<b and (x.data->>'end')::timestamptz>a)
   then continue; end if;
  insert into apexclock.fy_productivity_source(kind,source_key,data) values('hours','wiw:'||md5(person_name||'|'||extract(epoch from a)::text),
   (r-'priorJob'-'conflict'-'invalid')||'{"origin":"daily"}'::jsonb) on conflict do nothing;
  get diagnostics n=row_count; added:=added+n;
 end loop;
 return jsonb_build_object('added',added,'skipped',jsonb_array_length(p_rows)-added);
exception when raise_exception then return jsonb_build_object('error',sqlerrm);
when data_exception then return '{"error":"Invalid timesheet data."}'::jsonb;
end $$;
revoke all on function public.clock_import_wiw(text,jsonb) from public;
grant execute on function public.clock_import_wiw(text,jsonb) to anon,authenticated;
