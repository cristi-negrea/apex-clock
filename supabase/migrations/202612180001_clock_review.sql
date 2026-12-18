-- Additive preview API. Existing callers, historical rows and login methods stay intact.
create table apexclock.attendance_events (
 id bigint generated always as identity primary key, role text not null check(role in ('tech','sub')),
 person bigint not null, workday date not null, action text not null, detail text, stamp timestamptz default now(),
 prior jsonb, result jsonb, resolved timestamptz
);
alter table apexclock.attendance_events enable row level security;
revoke all on apexclock.attendance_events from public,anon,authenticated;
create index attendance_by_day on apexclock.attendance_events(workday,role,person,id);
create unique index one_pending on apexclock.attendance_events(role,person,workday) where action='request' and resolved is null;

-- Pair actual intervals by start date, including shifts finishing after midnight.
create view apexclock.work_blocks with (security_invoker=true) as
 with p as (
  select *,lag(at) over w prev,lag(kind) over w pk from apexclock.punches
  window w as (partition by sub_id order by at,id)
 )
 select 'sub'::text role,sub_id person,id,null::bigint job_id,(prev at time zone 'America/Cayman')::date workday,
  extract(epoch from at-prev)/60 mins,break_min from p where kind='out' and pk='in'
 union all select 'tech',tech_id,id,job_id,(start_at at time zone 'America/Cayman')::date,
  extract(epoch from end_at-start_at)/60,break_min from apexclock.tech_time where end_at is not null;
revoke all on apexclock.work_blocks from public,anon,authenticated;

-- Sum repeated scheduled visits by job. Never use the order of job switches as the lunch rule.
create function apexclock.allocate_lunch(k text, who bigint, d date, waiver boolean default null)
returns integer language plpgsql set search_path='' as $$
declare
 b record; chosen bigint[]; due int; remaining int; take int; share int; quota int; target bigint;
 total numeric; mismatch boolean:=false; waived boolean;
begin
 select coalesce(sum(mins),0) into total from apexclock.work_blocks where role=k and person=who and workday=d;
 select coalesce(waiver,(select detail='waive' from apexclock.attendance_events
   where role=k and person=who and workday=d and action='policy' order by id desc limit 1),false) into waived;
 due:=case when total>300 and not waived then 60 else 0 end;
 remaining:=due;
 if k='tech' and due>0 then
  with scheduled as (
   select job_id,sum(ends_at-starts_at) dur from apexclock.shifts where tech_id=who and published
    and job_id is not null and (starts_at at time zone 'America/Cayman')::date=d group by job_id
  ) select array_agg(job_id order by job_id) into chosen from scheduled where dur=(select max(dur) from scheduled);
  if chosen is null then
   mismatch:=true;
   with actual as (select job_id,sum(mins) dur from apexclock.work_blocks where role=k and person=who and workday=d group by job_id)
   select array_agg(job_id order by job_id) into chosen from actual where dur=(select max(dur) from actual);
  end if;
 end if;
 -- Work in minutes, assigning any odd remainder in stable job order.
 if k='tech' then
  update apexclock.tech_time set break_min=0 where tech_id=who and (start_at at time zone 'America/Cayman')::date=d and break_min<>0;
  foreach target in array coalesce(chosen,'{}'::bigint[]) loop
   share:=60/cardinality(chosen)+case when array_position(chosen,target)<=60%cardinality(chosen) then 1 else 0 end;
   quota:=share;
   for b in select * from apexclock.work_blocks where role=k and person=who and workday=d and job_id=target order by mins desc,id loop
    take:=least(quota,floor(b.mins)::int);
    update apexclock.tech_time set break_min=take where id=b.id;
    remaining:=remaining-take; quota:=quota-take;
    exit when quota=0;
   end loop;
   if quota>0 then mismatch:=true; end if;
  end loop;
 else
  update apexclock.punches set break_min=0 where id in (select id from apexclock.work_blocks where role=k and person=who and workday=d) and break_min<>0;
 end if;
 -- Preserve total time on unscheduled/short assignments and surface the allocation for review.
 for b in select * from apexclock.work_blocks where role=k and person=who and workday=d order by mins-break_min desc,id loop
  exit when remaining=0;
  take:=least(remaining,greatest(0,floor(b.mins)::int-b.break_min));
  if k='tech' then update apexclock.tech_time set break_min=break_min+take where id=b.id;
  else update apexclock.punches set break_min=break_min+take where id=b.id; end if;
  remaining:=remaining-take;
 end loop;
 insert into apexclock.attendance_events(role,person,workday,action,detail,result)
 values(k,who,d,'policy',case when waived then 'waive' else 'auto' end,
 jsonb_build_object('review',mismatch or remaining>0,'minutes',due-remaining,'jobs',chosen));
 return due-remaining;
end $$;
revoke all on function apexclock.allocate_lunch from public,anon,authenticated;

create function public.clock_staff_event(p_token text,p_action text,p_job bigint default null,p_job_name text default null,
 p_tech bigint default null,p_note text default null,p_day date default null,p_review boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s apexclock.sessions; r jsonb; d date; m int; td date:=(now() at time zone 'America/Cayman')::date;
begin
 s:=apexclock.sess(p_token);
 if s.token_hash is null then return '{"error":"signed_out"}'; end if;
 perform pg_advisory_xact_lock(hashtext('clock:'||s.kind||s.person_id));
 if p_action='request' then
  if p_day is null or p_day not between td-42 and td or nullif(trim(p_note),'') is null then return '{"error":"missing_fields"}'; end if;
  insert into apexclock.attendance_events(role,person,workday,action,detail)
    values(s.kind,s.person_id,p_day,'request',left(trim(p_note),500)) on conflict do nothing;
  return '{"ok":true}';
 end if;
 if s.kind='tech' then
  select (start_at at time zone 'America/Cayman')::date into d from apexclock.tech_time where tech_id=s.person_id and end_at is null;
  r:=public.clock_tech_punch(p_token,p_action,p_job,p_job_name,0,p_note)::jsonb;
 elsif s.kind='sub' then
  select (at at time zone 'America/Cayman')::date into d from apexclock.punches where sub_id=s.person_id order by at desc,id desc limit 1;
  r:=public.clock_sub_punch(p_token,p_action,p_tech,0,p_note)::jsonb;
 else return '{"error":"signed_out"}'; end if;
 if r ? 'error' then return r; end if;
 if p_action in ('start','in') then d:=td; end if;
 if p_action in ('end','out') or (p_action='switch' and d<>td) then
  m:=apexclock.allocate_lunch(s.kind,s.person_id,d);
  if p_review then
   insert into apexclock.attendance_events(role,person,workday,action,detail)
    values(s.kind,s.person_id,d,'request','Worked through lunch. Check the automatic deduction.')
    on conflict (role,person,workday) where action='request' and resolved is null
    do update set detail=left(apexclock.attendance_events.detail,500)||' • Worked through lunch';
  end if;
 end if;
 insert into apexclock.attendance_events(role,person,workday,action) values(s.kind,s.person_id,d,'punch');
 return r||jsonb_build_object('daily_break',m);
end $$;

create function public.clock_staff_sheet(p_token text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r jsonb:=public.clock_me(p_token)::jsonb; k text; who bigint; td date:=(now() at time zone 'America/Cayman')::date;
begin
 if r ? 'error' then return r; end if;
 k:=r->>'kind'; who:=(r->>'id')::bigint;
 return (r-'capture_gps')||jsonb_build_object(
 'shifts',apexclock.shifts_json((td-43)::timestamp at time zone 'America/Cayman',(td+29)::timestamp at time zone 'America/Cayman',k,who),
 'requests',coalesce((select jsonb_agg(jsonb_build_object('day',workday,'resolved',resolved,'detail',detail) order by id desc)
 from apexclock.attendance_events where person=who and role=k and action='request' and workday>=td-43),'[]'));
end $$;

-- Record edits, including movements across people/weeks. Leave historic GPS out of the audit.
create function apexclock.record_change() returns trigger language plpgsql security definer set search_path='' as $$
declare a jsonb:=to_jsonb(old)-array['lat','lng','end_lat','end_lng','accuracy_m'];
 b jsonb:=to_jsonb(new)-array['lat','lng','end_lat','end_lng','accuracy_m'];
 k text:=case when tg_table_name='tech_time' then 'tech' else 'sub' end;
begin
 if a is not null and b is not null and a=b then return null; end if;
 insert into apexclock.attendance_events(role,person,workday,action,detail,prior,result)
 select distinct k,(j->>(k||'_id'))::bigint,(coalesce(j->>'start_at',j->>'at')::timestamptz at time zone 'America/Cayman')::date,
 case when current_setting('apexclock.reason',true)<>'' or tg_op='DELETE' or b->>'source'='admin' or b->>'edited'='true' then 'edit' else 'change' end,
 nullif(current_setting('apexclock.reason',true),''),a,b
 from (values(a),(b)) as x(j) where j is not null;
 return null;
end $$;
revoke all on function apexclock.record_change from public,anon,authenticated;
create trigger clock_edit after insert or update or delete on apexclock.tech_time for each row execute function apexclock.record_change();
create trigger clock_edit after insert or update or delete on apexclock.punches for each row execute function apexclock.record_change();

create function public.clock_office_sheet(p_code text,p_from timestamptz,p_to timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
declare r jsonb:=public.clock_admin_data(p_code,p_from,p_to)::jsonb;
begin
 if r ? 'error' then return r; end if;
 return (r-'capture_gps')||jsonb_build_object('events',coalesce((select jsonb_agg(to_jsonb(e) order by id desc)
 from apexclock.attendance_events e where workday between (p_from at time zone 'America/Cayman')::date and (p_to at time zone 'America/Cayman')::date-1
 or (action='request' and resolved is null)),'[]'));
end $$;

create function public.clock_review(p_code text,p_kind text,p_person bigint,p_day date,p_action text,
 p_reason text default '',p_record jsonb default '{}',p_version bigint default 0)
returns jsonb language plpgsql security definer set search_path='' as $$
declare err text:=apexclock.admin_err(p_code); r jsonb; oid bigint:=(p_record->>'id')::bigint;
 tid bigint:=(p_record->>'tech')::bigint; d date; pid bigint; st timestamptz:=(p_record->>'start')::timestamptz;
 en timestamptz:=(p_record->>'end')::timestamptz; del boolean:=p_action='delete'; ver bigint;
begin
 if err is not null then return jsonb_build_object('error',err); end if;
 if p_kind not in ('tech','sub') or p_person is null or p_day is null then return '{"error":"missing_fields"}'; end if;
 perform pg_advisory_xact_lock(hashtext('clock:'||p_kind||p_person));
 if p_action='approve' then
  if extract(isodow from p_day)<>1 then return '{"error":"Invalid week"}'; end if;
  select coalesce(max(id),0) into ver from apexclock.attendance_events where role=p_kind and person=p_person and workday between p_day and p_day+6;
  if ver<>p_version or exists(select from apexclock.attendance_events where role=p_kind and person=p_person and workday between p_day and p_day+6 and action='request' and resolved is null) then return '{"error":"Review changes before approving."}'; end if;
  if (p_kind='tech' and exists(select from apexclock.tech_time where tech_id=p_person and end_at is null and (start_at at time zone 'America/Cayman')::date between p_day and p_day+6))
  or (p_kind='sub' and exists(select from apexclock.punches where sub_id=p_person and (at at time zone 'America/Cayman')::date between p_day and p_day+6 group by sub_id having count(*) filter(where kind='in')<>count(*) filter(where kind='out'))) then return '{"error":"Close incomplete entries before approval."}'; end if;
 elsif nullif(trim(p_reason),'') is null then return '{"error":"Enter a reason."}';
 elsif p_action='resolve' then
  update apexclock.attendance_events set resolved=now() where role=p_kind and person=p_person and workday=p_day and action='request' and resolved is null;
 elsif p_action in ('waive','auto') then
  perform set_config('apexclock.reason',p_reason,true);
  perform apexclock.allocate_lunch(p_kind,p_person,p_day,p_action='waive');
 elsif p_action in ('save','delete') then
  perform set_config('apexclock.reason',p_reason,true);
  if not del and (st is null or (st at time zone 'America/Cayman')::date<>p_day) then return '{"error":"Check entry date."}'; end if;
  if p_kind='tech' then
   select tech_id,(start_at at time zone 'America/Cayman')::date into pid,d from apexclock.tech_time where id=oid for update;
   if not del and (en<=st or exists(select from apexclock.tech_time where tech_id=p_person and id is distinct from oid and (en is null or start_at<en) and (end_at is null or end_at>st))) then return '{"error":"Check for overlapping or zero-length jobs."}'; end if;
   r:=public.clock_admin_save_tech_time(p_code,oid,p_person,(p_record->>'job')::bigint,st,en,0,p_record->>'note',del)::jsonb;
  else
   select sub_id,(at at time zone 'America/Cayman')::date into pid,d from apexclock.punches where id=oid for update;
   if not del and exists(select from apexclock.punches where sub_id=p_person and id is distinct from oid and at=st) then return '{"error":"Duplicate punch."}'; end if;
   r:=public.clock_admin_save_punch(p_code,oid,p_person,tid,p_record->>'kind',st,0,p_record->>'note',del)::jsonb;
  end if;
  if r ? 'error' then return r; end if;
  if pid is not null and (d<>p_day or pid<>p_person) then perform apexclock.allocate_lunch(p_kind,pid,d); end if;
  perform apexclock.allocate_lunch(p_kind,p_person,p_day);
  if p_kind='sub' and exists(select from apexclock.work_blocks where role='sub' and person=p_person and workday=p_day-1 and id=(r->>'id')::bigint) then perform apexclock.allocate_lunch('sub',p_person,p_day-1); end if;
  return r;
 else return '{"error":"Invalid review action"}'; end if;
 insert into apexclock.attendance_events(role,person,workday,action,detail) values(p_kind,p_person,p_day,p_action,left(p_reason,500));
 return '{"ok":true}';
end $$;
revoke all on function public.clock_review,public.clock_office_sheet,public.clock_staff_event,public.clock_staff_sheet from public;
grant execute on function public.clock_review,public.clock_office_sheet,public.clock_staff_event,public.clock_staff_sheet to anon,authenticated;
