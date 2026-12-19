-- Durable receipts for both immediate and deferred punches. No backdating live clocks.
create table apexclock.punch_receipts(
 role text not null, person bigint not null, operation uuid not null, captured timestamptz not null,
 received timestamptz not null default now(), payload jsonb not null, response jsonb not null,
 review_id bigint, primary key(role,person,operation)
);
alter table apexclock.punch_receipts enable row level security;
revoke all on apexclock.punch_receipts from public,anon,authenticated;
create index pending_receipts on apexclock.punch_receipts(role,person,review_id) where review_id is not null;
create function public.clock_submit_event(p_token text,p_operation uuid,p_at timestamptz,p_payload jsonb,p_delayed boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s apexclock.sessions; a text:=p_payload->>'action'; d date:=(p_at at time zone 'America/Cayman')::date;
 seen bigint[]; follow_ids bigint[]; crew_note text; msg text; rid bigint; r jsonb; j bigint:=(p_payload->>'job')::bigint; tech bigint:=(p_payload->>'tech')::bigint;
begin
 s:=apexclock.sess(p_token);
 if s.token_hash is null then return '{"error":"signed_out"}'; end if;
 perform pg_advisory_xact_lock(hashtext('clock:'||s.kind||s.person_id));
 select response into r from apexclock.punch_receipts where role=s.kind and person=s.person_id and operation=p_operation;
 if found then return r; end if;
 if a is null or p_operation is null or p_at is null or length(p_payload::text)>8192 or not
 ((s.kind='tech' and a in ('start','switch','end')) or (s.kind='sub' and a in ('in','out'))) then return '{"error":"missing_fields"}'; end if;
 if a='switch' then
  if jsonb_typeof(p_payload->'seen') is distinct from 'array' or jsonb_typeof(p_payload->'follow') is distinct from 'array' then
   return '{"error":"Refresh the crew before switching."}';
  end if;
  seen:=array(select value::bigint from jsonb_array_elements_text(p_payload->'seen'));
  follow_ids:=array(select value::bigint from jsonb_array_elements_text(p_payload->'follow'));
  if not (follow_ids <@ seen) then return '{"error":"Invalid crew selection."}'; end if;
 end if;
 if p_delayed is not false or abs(extract(epoch from now()-p_at))>90 or exists(
  select from apexclock.punch_receipts p join apexclock.attendance_events e on e.id=p.review_id
  where p.role=s.kind and p.person=s.person_id and e.resolved is null and e.workday=d
 ) then
  if a='switch' then
   select string_agg(coalesce(su.name,'Sub')||' #'||v.id||
     case when v.id=any(follow_ids) then ' moves' else ' stays' end, ', ' order by v.id)
    into crew_note from unnest(seen) v(id) left join apexclock.subs su on su.id=v.id;
   crew_note:=' · crew at capture: '||coalesce(crew_note,'none')||' · from entry '||left(coalesce(p_payload->>'entry','unknown'),40);
  end if;
  msg:='Offline '||a||' · '||to_char(p_at at time zone 'America/Cayman','YYYY-MM-DD HH24:MI:SS')||' Cayman'
   ||coalesce(' · job #'||j||' '||coalesce((select name from apexclock.jobs where id=j),'unknown'),'')
   ||coalesce(crew_note,'')
   ||coalesce(' · '||left(p_payload->>'job_name',120),'')||coalesce(' · tech #'||tech,'')
   ||coalesce(' · '||nullif(left(p_payload->>'note',500),''),'')
   ||case when p_payload->>'review'='true' then ' · lunch review' else '' end;
  insert into apexclock.attendance_events(role,person,workday,action,detail)
  values(s.kind,s.person_id,d,'request',msg)
  on conflict(role,person,workday) where action='request' and resolved is null
  do update set detail=concat_ws(' / ',apexclock.attendance_events.detail,excluded.detail) returning id into rid;
  r:=jsonb_build_object('pending',true,'at',p_at,'review_id',rid);
 else
  if a='switch' then
   r:=public.clock_switch_crew(p_token,j,p_payload->>'job_name',follow_ids,seen,(p_payload->>'entry')::bigint);
  else
   r:=public.clock_staff_event(p_token,a,j,p_payload->>'job_name',tech,p_payload->>'note',null,coalesce((p_payload->>'review')::boolean,false));
  end if;
  if r ? 'error' then return r; end if;
 end if;
 insert into apexclock.punch_receipts(role,person,operation,captured,payload,response,review_id)
 values(s.kind,s.person_id,p_operation,p_at,p_payload,r,rid);
 return r;
end $$;
revoke all on function public.clock_submit_event from public;
grant execute on function public.clock_submit_event to anon,authenticated;

-- Return the authoritative pending IDs, including requests older than the visible calendar.
create function public.clock_mobile_sheet(p_token text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare m jsonb:=public.clock_staff_sheet(p_token);
begin
 if m ? 'error' then return m; end if;
 return m||jsonb_build_object('pending_ids',coalesce((
  select jsonb_agg(p.operation) from apexclock.punch_receipts p
  join apexclock.attendance_events e on e.id=p.review_id
  where p.role=m->>'kind' and p.person=(m->>'id')::bigint and e.resolved is null
 ),'[]'::jsonb));
end $$;
revoke all on function public.clock_mobile_sheet from public;
grant execute on function public.clock_mobile_sheet to anon,authenticated;
