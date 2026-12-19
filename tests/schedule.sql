-- Disposable CI PostgreSQL only. No Supabase connection or credentials.
begin;
create role anon;
create role authenticated;
create schema apexclock;
set search_path=apexclock,public;
create table sessions(token_hash text,kind text,person_id bigint);
create table techs(id bigint,name text);
create table subs(id bigint,name text);
create table jobs(id bigint,name text,zoho_number text);
create table shifts(id bigint generated always as identity,tech_id bigint,job_id bigint,starts_at timestamptz,ends_at timestamptz,note text,published boolean default false);
create table shift_templates(id bigint);
create table shift_subs(shift_id bigint,sub_id bigint);
create table punches(id bigint,sub_id bigint,tech_id bigint,kind text,at timestamptz,edited boolean);
create table tech_time(id bigint,tech_id bigint,job_id bigint,end_at timestamptz);
insert into techs values(1,'Lead');
insert into subs values(2,'Crew');
insert into jobs values(3,'Warehouse',null);
insert into sessions values('synthetic','tech',1),('worker','sub',2);
insert into punches values(9,2,1,'in',now()-interval '2 hours',false);
insert into tech_time values(4,1,3,null);
create function sess(text) returns apexclock.sessions language sql as $$select * from apexclock.sessions where token_hash=$1$$;
create function admin_err(text) returns text language sql as $$select case when $1='fixture' then null else 'bad_code' end$$;
create function shifts_json(timestamptz,timestamptz,p_kind text,p_person bigint) returns json language sql as $$
 select json_agg(json_build_object('note', sh.note, 'id',sh.id)) from apexclock.shifts sh
$$;
create function public.clock_admin_data(text,timestamptz,timestamptz) returns json language sql as $$
 select json_agg(json_build_object('edited', p.edited)) from apexclock.punches p
$$;
create function public.clock_staff_event(text,text,bigint,text) returns jsonb language sql as $$select jsonb_build_object('at',now())$$;
create function public.clock_admin_save_shift(text,bigint,bigint,bigint,timestamptz,timestamptz,text,bigint[],boolean,integer,text)
 returns json language plpgsql as $$
declare n bigint;
begin
 if $2 is null then
  insert into apexclock.shifts(tech_id,job_id,starts_at,ends_at,note) values($3,$4,$5,$6,$7) returning id into n;
  insert into apexclock.shift_subs select n,unnest($8);
 else n:=$2; end if;
 return json_build_object('id',n);
end $$;
create function public.clock_admin_publish(text,timestamptz,timestamptz) returns jsonb language sql as $$select '{}'::jsonb$$;
create function public.clock_admin_templates(text) returns jsonb language sql as $$select '[]'::jsonb$$;
reset search_path;
\ir ../supabase/migrations/202612180004_clock_schedule.sql
do $$
declare t timestamptz:=now()+interval '2 days';
 item jsonb:=jsonb_build_object('p_start',t,'p_end',t+interval '9 hours','p_tech',1,'p_job',3,'p_subs',array[2],'site','123 Demo');
 r jsonb; sid bigint;
begin
 assert public.clock_plan_templates('fixture')='[]'::jsonb;
 assert public.clock_plan_publish('fixture',t,t+interval '1 day')='{}'::jsonb;
 assert public.clock_plan_save('wrong',jsonb_build_array(item)) ? 'error';
 assert public.clock_staff_plan('wrong') ? 'error';
 r:=public.clock_plan_save('fixture',jsonb_build_array(item,item));
 assert r ? 'error',r::text;
 assert (select count(*)=0 from apexclock.shifts);
 r:=public.clock_plan_save('fixture',jsonb_build_array(item));
 assert r->>'saved'='1',r::text;
 update apexclock.shifts set published=true returning id into sid;
 assert public.clock_plan_save('fixture',jsonb_build_array(item||'{"p_tech":5}')) ? 'error';
 assert public.clock_plan_save('fixture',jsonb_build_array(item||'{"p_subs":[]}')) ? 'error';
 assert public.clock_staff_plan('synthetic','confirm',jsonb_build_object('id',sid,'revision',2)) ? 'error';
 perform public.clock_staff_plan('worker','confirm',jsonb_build_object('id',sid,'revision',1));
 assert (apexclock.shifts_json(t,t,null,null)::jsonb->0->>'confirmed')='1';
 perform public.clock_plan_save('fixture',jsonb_build_array(item||jsonb_build_object('p_id',sid,'revision',1)));
 assert (apexclock.shifts_json(t,t,null,null)::jsonb->0->>'confirmed')='0';
 r:=public.clock_staff_plan('worker','request',jsonb_build_object('category','time off','starts',t+interval '1 day','ends',t+interval '2 days'));
 assert r->'items'->0->>'status'='pending';
 r:=public.clock_office_plan('fixture',t,t+interval '5 days',(r->'items'->0->>'id')::bigint,'approved');
 assert r->'items'->0->>'status'='approved';
 r:=public.clock_plan_save('fixture',jsonb_build_array(item||jsonb_build_object('p_start',t+interval '1 day','p_end',t+interval '32 hours')));
 assert r->>'error' like 'Approved absence%',r::text;
 assert public.clock_switch_crew('synthetic',4,null,'{}','{}',4) ? 'error';
 perform public.clock_switch_crew('synthetic',4,null,'{}',array[2]::bigint[],4);
 assert (public.clock_admin_data('fixture',t,t)::jsonb->0->'moves'->0->>'job_id')='3';
end $$;
rollback;
