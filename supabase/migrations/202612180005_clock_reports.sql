-- In-app reports only. Independent of Zoho Mail and the existing Friday job.
create table apexclock.report_schedule (
 singleton boolean primary key default true check(singleton),
 cadence text not null default 'off' check(cadence in ('off','daily','weekly','monthly')),
 run_hour int not null default 8 check(run_hour between 0 and 23)
);
insert into apexclock.report_schedule default values;
create table apexclock.report_runs (
 cadence text not null, first_day date not null, last_day date not null, generated timestamptz not null default now(),
 people int not null, net_hours numeric not null, primary key(cadence,last_day)
);
alter table apexclock.report_schedule enable row level security;
alter table apexclock.report_runs enable row level security;
revoke all on apexclock.report_schedule,apexclock.report_runs from public,anon,authenticated;
create function apexclock.prepare_report() returns void language plpgsql set search_path='' as $$
declare t timestamp:=now() at time zone 'America/Cayman'; c text; start_date date; end_date date;
begin
 select cadence into c from apexclock.report_schedule where run_hour<=extract(hour from t);
 if c is null or c='off' then return; end if;
 end_date:=date_trunc(case c when 'daily' then 'day' when 'weekly' then 'week' else 'month' end,t)::date-1;
 start_date:=case c when 'daily' then end_date when 'weekly' then end_date-6 else date_trunc('month',end_date::timestamp)::date end;
 if exists(select from apexclock.report_runs where cadence=c and last_day=end_date) then return; end if;
 insert into apexclock.report_runs(cadence,first_day,last_day,people,net_hours)
 select c,start_date,end_date,count(distinct (role,person)),round(coalesce(sum(greatest(0,mins-coalesce(break_min,0))),0)/60,2)
 from apexclock.work_blocks where workday between start_date and end_date on conflict do nothing;
end $$;
revoke all on function apexclock.prepare_report() from public,anon,authenticated;
create function public.clock_report_schedule(p_code text,p_cadence text default null,p_hour int default null)
 returns jsonb language plpgsql security definer set search_path='' as $$
declare err text:=apexclock.admin_err(p_code);
begin
 if err is not null then return jsonb_build_object('error',err);end if;
 if p_cadence is not null then
 update apexclock.report_schedule set cadence=p_cadence,run_hour=p_hour where singleton;
 end if;
 return (select to_jsonb(s) from apexclock.report_schedule s)||jsonb_build_object('runs',
 (select jsonb_agg(r) from (select * from apexclock.report_runs order by generated desc limit 12) r));
end $$;
revoke all on function public.clock_report_schedule(text,text,int) from public;
grant execute on function public.clock_report_schedule(text,text,int) to anon,authenticated;
select cron.schedule('apexclock-inapp-reports','0 * * * *','select apexclock.prepare_report()');
