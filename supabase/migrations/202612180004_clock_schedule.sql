-- Apex Clock scheduling. Existing shift, time and punch IDs remain intact.
alter table apexclock.shifts add column site text, add column revision bigint not null default 1;
create table apexclock.shift_confirmations(
 shift_id bigint not null, revision bigint not null, role text not null, person bigint not null,
 confirmed timestamptz not null default now(),primary key(shift_id,revision,role,person)
);
create table apexclock.availability(
 id bigint generated always as identity primary key, role text not null, person bigint not null,
 category text not null check(category in ('available','unavailable','time off')),
 starts timestamptz not null, ends timestamptz not null check(ends>starts), note text,
 status text not null default 'pending' check(status in ('pending','approved','declined','cancelled')),
 created timestamptz not null default now(), decided timestamptz
);
create index availability_by_person on apexclock.availability(role,person,starts,ends);
create unique index availability_active on apexclock.availability(role,person,category,starts,ends) where status in ('pending','approved');
create table apexclock.crew_moves(
 punch bigint not null, sub_id bigint not null, tech_id bigint not null, at timestamptz not null,
 job_id bigint, primary key(punch,at)
);
alter table apexclock.shift_confirmations enable row level security;
alter table apexclock.availability enable row level security;
alter table apexclock.crew_moves enable row level security;
revoke all on apexclock.shift_confirmations,apexclock.availability,apexclock.crew_moves from public,anon,authenticated;

-- Extend the current serializers in place, retaining authentication and existing fields.
do $do$
declare def text; extended text;
begin
 def:=pg_get_functiondef('apexclock.shifts_json(timestamptz,timestamptz,text,bigint)'::regprocedure);
 extended:=replace(def,'''note'', sh.note,',$sql$'note', sh.note, 'site', sh.site, 'revision', sh.revision,
  'confirmed',(select count(*) from apexclock.shift_confirmations c where c.shift_id=sh.id and c.revision=sh.revision
  and (p_kind is null or (c.role=p_kind and c.person=p_person))),$sql$);
 if extended=def then raise exception 'Unexpected shift serializer'; end if;
 execute extended;
 def:=pg_get_functiondef('public.clock_admin_data(text,timestamptz,timestamptz)'::regprocedure);
 extended:=replace(def,'''edited'', p.edited)', $sql$'edited', p.edited,
  'moves',(select json_agg(json_build_object('at',m.at,'job_id',m.job_id,'job',j.name,'job_so',j.zoho_number) order by m.at)
    from apexclock.crew_moves m left join apexclock.jobs j on j.id=m.job_id
    where m.punch=p.id and m.sub_id=p.sub_id and m.tech_id=p.tech_id))$sql$);
 if extended=def then raise exception 'Unexpected time serializer'; end if;
 execute extended;
end $do$;

create function public.clock_staff_plan(p_token text,p_action text default 'list',p_item jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare s apexclock.sessions:=apexclock.sess(p_token); a timestamptz:=(p_item->>'starts')::timestamptz;
 b timestamptz:=(p_item->>'ends')::timestamptz; k text:=p_item->>'category'; sid bigint:=(p_item->>'id')::bigint;
begin
 if s.token_hash is null then return '{"error":"signed_out"}'; end if;
 if p_action='confirm' then
  perform 1 from apexclock.shifts h where h.id=sid and h.published and h.revision=(p_item->>'revision')::bigint
   and ((s.kind='tech' and h.tech_id=s.person_id) or (s.kind='sub' and exists(
    select from apexclock.shift_subs x where x.shift_id=h.id and x.sub_id=s.person_id))) for share;
  if not found then return '{"error":"Shift changed. Refresh your schedule."}'; end if;
  insert into apexclock.shift_confirmations(shift_id,revision,role,person)
   values(sid,(p_item->>'revision')::bigint,s.kind,s.person_id) on conflict do nothing;
 elsif p_action='request' then
  if a is null or b is null or b<=a or b<=now() or b-a>interval '1 year' or k is null or k not in ('available','unavailable','time off')
   then return '{"error":"Check dates and request type."}'; end if;
  insert into apexclock.availability(role,person,category,starts,ends,note)
   values(s.kind,s.person_id,k,a,b,left(p_item->>'note',500)) on conflict do nothing;
 elsif p_action='cancel' then
  update apexclock.availability set status='cancelled',decided=now() where id=sid and role=s.kind and person=s.person_id and status='pending';
 end if;
 return jsonb_build_object('items',coalesce((select jsonb_agg(x order by x.starts) from apexclock.availability x
 where role=s.kind and person=s.person_id and (ends>now()-interval '30 days' or status='pending')),'[]'));
end $$;

create function public.clock_office_plan(p_code text,p_from timestamptz,p_to timestamptz,p_id bigint default null,p_status text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare err text:=apexclock.admin_err(p_code);
begin
 if err is not null then return jsonb_build_object('error',err);end if;
 if p_id is not null then
  perform pg_advisory_xact_lock(hashtext('apexclock.shift.plan'));
  update apexclock.availability set status=p_status,decided=now() where id=p_id
   and ((status='pending' and p_status in ('approved','declined')) or (status='approved' and p_status='cancelled'));
  if not found then return '{"error":"Request changed. Refresh the schedule."}'; end if;
 end if;
 return jsonb_build_object('items',coalesce((select jsonb_agg(x order by starts) from apexclock.availability x
 where status='pending' or (status='approved' and starts<p_to and ends>p_from)),'[]'),
 'assigned',coalesce((select jsonb_agg(distinct job_id) from apexclock.shifts where ends_at>now() and tech_id is not null and job_id is not null),'[]'));
end $$;

-- All dates and members of a recurring series succeed together or roll back together.
create function public.clock_plan_save(p_code text,p_rows jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare err text:=apexclock.admin_err(p_code); x jsonb; sid bigint; t bigint; subs bigint[]; a timestamptz; b timestamptz;
 res jsonb; bad text; deleting boolean; n int:=0;
begin
 if err is not null then return jsonb_build_object('error',err);end if;
 if jsonb_array_length(p_rows) not between 1 and 500 then return '{"error":"Save between 1 and 500 shifts at once."}'; end if;
 perform pg_advisory_xact_lock(hashtext('apexclock.shift.plan'));
 for x in select value from jsonb_array_elements(p_rows) loop
  sid:=(x->>'p_id')::bigint; t:=(x->>'p_tech')::bigint;
  a:=(x->>'p_start')::timestamptz; b:=(x->>'p_end')::timestamptz; deleting:=coalesce((x->>'p_delete')::boolean,false);
  subs:=array(select value::bigint from jsonb_array_elements_text(x->'p_subs'));
  if sid is not null and not exists(select from apexclock.shifts where id=sid and revision=(x->>'revision')::bigint for update)
   then raise exception 'Shift changed. Refresh the schedule.'; end if;
  if not deleting then
   select coalesce(te.name,su.name,'Crew') into bad from apexclock.shifts h
    left join apexclock.techs te on te.id=h.tech_id and h.tech_id=t
    left join apexclock.shift_subs ss on ss.shift_id=h.id and ss.sub_id=any(subs)
    left join apexclock.subs su on su.id=ss.sub_id
    where h.id is distinct from sid and h.starts_at<b and h.ends_at>a and (h.tech_id=t or ss.sub_id is not null) limit 1;
   if found then raise exception '% already scheduled during this shift on %',bad,(a at time zone 'America/Cayman')::date; end if;
   if exists(select from apexclock.availability where status='approved' and category<>'available' and starts<b and ends>a
    and ((role='tech' and person=t) or (role='sub' and person=any(subs)))) then
    raise exception 'Approved absence overlaps this shift on %',(a at time zone 'America/Cayman')::date;
   end if;
  end if;
  res:=public.clock_admin_save_shift(p_code,sid,t,(x->>'p_job')::bigint,a,b,x->>'p_note',subs,deleting,
   (x->>'p_break')::integer,x->>'p_color')::jsonb;
  if res ? 'error' then raise exception '%',res->>'error';end if;
  if not deleting then
   update apexclock.shifts set site=nullif(left(trim(x->>'site'),400),''),revision=revision+case when sid is null then 0 else 1 end
    where id=(res->>'id')::bigint;
  end if;
  n:=n+1;
 end loop;
 return jsonb_build_object('saved',n);
exception when raise_exception then return jsonb_build_object('error',sqlerrm);
end $$;

-- A held job is tied to this clock-in only. A null job resumes following the technician.
create function public.clock_switch_crew(p_token text,p_job bigint,p_job_name text,p_follow bigint[],p_seen bigint[],p_entry bigint)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s apexclock.sessions:=apexclock.sess(p_token); prev bigint; r jsonb; x record; held bigint; ids bigint[];
begin
 if s.token_hash is null or s.kind<>'tech' then return '{"error":"signed_out"}';end if;
 perform pg_advisory_xact_lock(hashtext('clock:tech'||s.person_id));
 select job_id into prev from apexclock.tech_time where tech_id=s.person_id and id=p_entry and end_at is null for update;
 if not found then return '{"error":"Job changed. Refresh first."}';end if;
 for x in select distinct unnest(p_seen) as id order by 1 loop
  perform pg_advisory_xact_lock(hashtext('clock:sub'||x.id));
 end loop;
 select array(select q.sub_id from (select distinct on(sub_id) sub_id,tech_id,kind from apexclock.punches order by sub_id,at desc,id desc) q
  where q.kind='in' and q.tech_id=s.person_id order by sub_id) into ids;
 if ids is distinct from array(select unnest(p_seen) order by 1) then return '{"error":"Crew changed. Refresh first."}';end if;
 r:=public.clock_staff_event(p_token,'switch',p_job,p_job_name);
 if r ? 'error' then return r; end if;
 for x in select distinct on(sub_id) id,sub_id from apexclock.punches where sub_id=any(ids) order by sub_id,at desc,id desc loop
  select job_id into held from apexclock.crew_moves where punch=x.id order by at desc limit 1;
  insert into apexclock.crew_moves values(x.id,x.sub_id,s.person_id,(r->>'at')::timestamptz,
    case when x.sub_id=any(p_follow) then null else coalesce(held,prev) end);
 end loop;
 return r;
end $$;
revoke all on function public.clock_switch_crew,public.clock_plan_save,public.clock_staff_plan,public.clock_office_plan from public;
grant execute on function public.clock_switch_crew,public.clock_plan_save,public.clock_staff_plan,public.clock_office_plan to anon,authenticated;

-- Site addresses travel with templates, independent of work instructions.
alter table apexclock.shift_templates add column site text;
create function public.clock_plan_templates(p_code text,p_save jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare err text:=apexclock.admin_err(p_code); r jsonb;
begin
 if err is not null then return jsonb_build_object('error',err);end if;
 if p_save is not null then
  r:=public.clock_admin_save_template(p_code,(p_save->>'p_id')::bigint,p_save->>'p_start',p_save->>'p_end',
   (p_save->>'p_break')::integer,p_save->>'p_color',(p_save->>'p_job')::bigint,p_save->>'p_note',(p_save->>'p_delete')::boolean)::jsonb;
  if r ? 'error' then return r; end if;
  update apexclock.shift_templates set site=nullif(left(trim(p_save->>'site'),400),'') where id=(r->>'id')::bigint;
  return r;
 end if;
 return coalesce((select jsonb_agg(x||jsonb_build_object('site',t.site) order by n)
 from jsonb_array_elements(public.clock_admin_templates(p_code)::jsonb) with ordinality as data(x,n)
 join apexclock.shift_templates t on t.id=(x->>'id')::bigint),'[]'::jsonb);
end $$;

-- Recheck inside the same lock as saves and approvals, including overnight shifts.
create function public.clock_plan_publish(p_code text,p_from timestamptz,p_to timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
declare err text:=apexclock.admin_err(p_code);
begin
 if err is not null then return jsonb_build_object('error',err);end if;
 perform pg_advisory_xact_lock(hashtext('apexclock.shift.plan'));
 if exists(
  select from apexclock.shifts a where not a.published and a.starts_at>=p_from and a.starts_at<p_to and (
   exists(select from apexclock.shifts b where b.id<>a.id and b.starts_at<a.ends_at and b.ends_at>a.starts_at
     and (a.tech_id=b.tech_id or exists(select from apexclock.shift_subs x join apexclock.shift_subs y using(sub_id)
     where x.shift_id=a.id and y.shift_id=b.id)))
   or exists(select from apexclock.availability v where v.status='approved' and v.category<>'available'
    and v.starts<a.ends_at and v.ends>a.starts_at and ((v.role='tech' and v.person=a.tech_id) or
    (v.role='sub' and exists(select from apexclock.shift_subs z where z.shift_id=a.id and z.sub_id=v.person))))
  )
 ) then return '{"error":"Resolve schedule conflicts before publishing."}';end if;
 return public.clock_admin_publish(p_code,p_from,p_to)::jsonb;
end $$;
revoke all on function public.clock_plan_templates,public.clock_plan_publish from public;
grant execute on function public.clock_plan_templates,public.clock_plan_publish to anon,authenticated;
