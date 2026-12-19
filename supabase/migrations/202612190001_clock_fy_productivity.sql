-- Historical productivity is a parallel, private ledger. Existing punch, schedule and job tables are unchanged.
create table apexclock.fy_productivity_source(
 kind text not null check(kind in ('orders','invoices','materials','hours','projects')),
 source_key text not null,
 data jsonb not null,
 primary key(kind,source_key)
);
create table apexclock.fy_productivity_mapping(
 kind text not null check(kind in ('site','person','entry')),
 source_key text not null check(length(source_key) between 1 and 500),
 target text not null check(length(target) between 1 and 500),
 primary key(kind,source_key)
);
create table apexclock.fy_productivity_rate(
 person text not null check(length(person) between 1 and 200),
 effective date not null check(effective between date '2026-04-01' and date '2027-03-31'),
 rate numeric(12,2) not null check(rate>=0 and rate<100000),
 ot numeric(6,3) not null check(ot between 1 and 10),
 double_ot numeric(6,3) not null check(double_ot between 1 and 10),
 primary key(person,effective)
);
alter table apexclock.fy_productivity_source enable row level security;
alter table apexclock.fy_productivity_mapping enable row level security;
alter table apexclock.fy_productivity_rate enable row level security;
revoke all on apexclock.fy_productivity_source,apexclock.fy_productivity_mapping,apexclock.fy_productivity_rate from public,anon,authenticated;

-- Use Apex Clock's existing single-admin code verification (staff sessions cannot access this ledger).
create function public.clock_fy_productivity(p_code text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare err text:=apexclock.admin_err(p_code);
begin
 if err is not null then return jsonb_build_object('error',err); end if;
 return jsonb_build_object(
 'source',coalesce((select jsonb_object_agg(kind,items) from
 (select kind,jsonb_object_agg(source_key,data) items from apexclock.fy_productivity_source group by kind) s),'{}'::jsonb),
 'mappings',coalesce((select jsonb_agg(to_jsonb(m)) from apexclock.fy_productivity_mapping m),'[]'::jsonb),
 'rates',coalesce((select jsonb_agg(to_jsonb(r) order by effective) from apexclock.fy_productivity_rate r),'[]'::jsonb));
end $$;
create function public.clock_fy_productivity_edit(p_code text,p_kind text,p_key text,p_value jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare err text:=apexclock.admin_err(p_code); t text;
begin
 if err is not null then return jsonb_build_object('error',err); end if;
 if p_kind='rate' then
  insert into apexclock.fy_productivity_rate(person,effective,rate,ot,double_ot)
  values(p_key,(p_value->>'effective')::date,(p_value->>'rate')::numeric,(p_value->>'ot')::numeric,(p_value->>'double_ot')::numeric)
  on conflict(person,effective) do update set rate=excluded.rate,ot=excluded.ot,double_ot=excluded.double_ot;
 elsif p_kind in ('site','entry','person') then
  t:=p_value->>'target';
  if t is null or t='' then
   delete from apexclock.fy_productivity_mapping where kind=p_kind and source_key=p_key;
  else
   if p_kind='entry' and not exists(select 1 from apexclock.fy_productivity_source where kind='hours' and source_key=p_key) then return '{"error":"Unknown historical entry"}'; end if;
   if p_kind='person' and t<>'historical' and not exists(select 1 from apexclock.techs where 'tech:'||id=t) and not exists(select 1 from apexclock.subs where 'sub:'||id=t) then return '{"error":"Unknown person"}'; end if;
   if p_kind in ('site','entry') and t not in ('indirect','unallocated') and t !~ '^SG-[0-9]+$' and not exists(select 1 from apexclock.jobs where 'job:'||id=t) then return '{"error":"Unknown job"}'; end if;
   insert into apexclock.fy_productivity_mapping(kind,source_key,target) values(p_kind,p_key,t)
   on conflict(kind,source_key) do update set target=excluded.target;
  end if;
 else return '{"error":"Unknown action"}';
 end if;
 return '{"ok":true}';
end $$;
revoke all on function public.clock_fy_productivity(text),public.clock_fy_productivity_edit(text,text,text,jsonb) from public;
grant execute on function public.clock_fy_productivity(text),public.clock_fy_productivity_edit(text,text,text,jsonb) to anon,authenticated;
