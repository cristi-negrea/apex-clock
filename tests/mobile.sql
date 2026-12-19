-- Runs after the scheduling fixture, in the same disposable CI database.
create table apexclock.attendance_events(id bigint generated always as identity primary key,
 role text,person bigint,workday date,action text,detail text,resolved timestamptz);
create unique index one_pending on apexclock.attendance_events(role,person,workday) where action='request' and resolved is null;
create function public.clock_staff_sheet(text) returns jsonb language sql as $$
 select coalesce((select jsonb_build_object('kind',kind,'id',person_id) from apexclock.sessions where token_hash=$1),'{"error":"signed_out"}')
$$;
create function public.clock_staff_event(text,text,bigint,text,bigint,text,date,boolean) returns jsonb language sql as $$
 select jsonb_build_object('at',now(),'action',$2)
$$;
\ir ../supabase/migrations/202612180006_clock_receipts.sql
do $$
declare stamp timestamptz:='2026-12-05 03:00:00+00'; op uuid:=gen_random_uuid(); reply jsonb; payload jsonb;
begin
 insert into apexclock.subs values(7,'Second');
 insert into apexclock.punches values(12,7,1,'in',now()-interval '2 hours',false);
 payload:='{"action":"switch","job":3,"entry":4,"seen":[2,7],"follow":[7]}';
 assert public.clock_submit_event('invalid',op,stamp,payload,true) ? 'error';
 assert public.clock_submit_event('worker',op,stamp,payload,true) ? 'error';
 reply:=public.clock_submit_event('synthetic',op,stamp,payload,true);
 assert reply->>'pending'='true',reply::text;
 assert reply=public.clock_submit_event('synthetic',op,stamp,payload,true);
 assert (select count(*)=1 and bool_and(captured=stamp) from apexclock.punch_receipts);
 assert (select workday='2026-12-04' and detail like '%Crew #2 stays%Second #7 moves%' from apexclock.attendance_events);
 assert jsonb_array_length(public.clock_mobile_sheet('synthetic')->'pending_ids')=1;
 assert jsonb_array_length(public.clock_mobile_sheet('worker')->'pending_ids')=0;
 perform public.clock_submit_event('synthetic',gen_random_uuid(),stamp+interval '1 minute','{"action":"end"}',true);
 assert (select count(*)=1 from apexclock.attendance_events);
 update apexclock.attendance_events set resolved=now();
 assert jsonb_array_length(public.clock_mobile_sheet('synthetic')->'pending_ids')=0;
 -- Start independent online switch case (the previous fixture used the same transaction timestamp).
 update apexclock.crew_moves set at=at-interval '1 hour';
 op:=gen_random_uuid();
 reply:=public.clock_submit_event('synthetic',op,now(),payload,false);
 assert reply ? 'at' and not (reply ? 'pending'),reply::text;
 assert reply=public.clock_submit_event('synthetic',op,now(),payload,true);
 assert (select count(*)=2 from apexclock.crew_moves where at=now());
 assert (select job_id is null from apexclock.crew_moves where at=now() and sub_id=7);
 assert (select job_id=3 from apexclock.crew_moves where at=now() and sub_id=2);
 assert (public.clock_submit_event('worker',gen_random_uuid(),now(),'{"action":"in","tech":1}',false)->>'action')='in';
 assert (public.clock_submit_event('worker',gen_random_uuid(),now(),'{"action":"out"}',true)->>'pending')='true';
end $$;
rollback;
