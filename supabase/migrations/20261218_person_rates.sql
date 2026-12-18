-- Apex Clock: cost per hour per person (subs default $18). Run once in Supabase > SQL Editor.
alter table apexclock.techs add column if not exists rate numeric(8,2);
alter table apexclock.subs add column if not exists rate numeric(8,2) default 18;
update apexclock.subs set rate = 18 where rate is null;

drop function if exists public.clock_admin_save_person(text, text, bigint, text, boolean, text);
create or replace function public.clock_admin_save_person(p_code text, p_type text, p_id bigint, p_name text, p_active boolean default true, p_pin text default null, p_rate text default null)
 returns json language plpgsql security definer set search_path to ''
as $function$
declare nid bigint; e text := apexclock.admin_err(p_code); ph text; r numeric; keep_r boolean := p_rate is null;
begin
  if e is not null then return json_build_object('error', e); end if;
  if coalesce(trim(p_name), '') = '' then return json_build_object('error', 'name_required'); end if;
  if p_type not in ('tech', 'sub') then return json_build_object('error', 'bad_type'); end if;
  if p_pin is not null and p_pin <> '' and p_pin !~ '^[0-9]{4}$' then return json_build_object('error', 'pin_4_digits'); end if;
  if p_rate is not null and trim(p_rate) <> '' then
    if trim(p_rate) !~ '^[0-9]+(\.[0-9]{1,2})?$' or trim(p_rate)::numeric > 9999 then return json_build_object('error', 'bad_rate'); end if;
    r := trim(p_rate)::numeric;
  end if;
  ph := case when coalesce(p_pin, '') <> '' then extensions.crypt(p_pin, extensions.gen_salt('bf')) end;
  if p_type = 'tech' then
    if p_id is null then insert into apexclock.techs(name, active, pin_hash, rate) values (trim(p_name), coalesce(p_active, true), ph, r) returning id into nid;
    else update apexclock.techs set name = trim(p_name), active = coalesce(p_active, true), rate = case when keep_r then rate else r end,
           pin_hash = case when p_pin is null then pin_hash when p_pin = '' then null else ph end where id = p_id returning id into nid; end if;
  else
    if p_id is null then insert into apexclock.subs(name, active, pin_hash, rate) values (trim(p_name), coalesce(p_active, true), ph, case when keep_r then 18 else r end) returning id into nid;
    else update apexclock.subs set name = trim(p_name), active = coalesce(p_active, true), rate = case when keep_r then rate else r end,
           pin_hash = case when p_pin is null then pin_hash when p_pin = '' then null else ph end where id = p_id returning id into nid; end if;
  end if;
  if p_id is not null and (p_pin is not null or not coalesce(p_active, true)) then
    delete from apexclock.sessions where kind = p_type and person_id = p_id;
    delete from apexclock.pin_fails where kind = p_type and person_id = p_id;
  end if;
  return json_build_object('id', nid);
exception when unique_violation then return json_build_object('error', 'name_exists');
end $function$;
revoke all on function public.clock_admin_save_person(text, text, bigint, text, boolean, text, text) from public;
grant execute on function public.clock_admin_save_person(text, text, bigint, text, boolean, text, text) to anon, authenticated;

create or replace function public.clock_admin_data(p_code text, p_from timestamp with time zone, p_to timestamp with time zone)
 returns json language plpgsql security definer set search_path to ''
as $function$
declare e text := apexclock.admin_err(p_code);
begin
  if e is not null then return json_build_object('error', e); end if;
  return json_build_object(
    'techs', (select coalesce(json_agg(json_build_object('id', id, 'name', name, 'active', active, 'has_pin', pin_hash is not null, 'rate', rate) order by name), '[]') from apexclock.techs),
    'subs', (select coalesce(json_agg(json_build_object('id', id, 'name', name, 'active', active, 'has_pin', pin_hash is not null, 'rate', rate) order by name), '[]') from apexclock.subs),
    'jobs', apexclock.jobs_json(true), 'zoho_connected', exists (select 1 from apexclock.settings where key = 'zoho_refresh'), 'zoho_synced_at', (select value from apexclock.settings where key = 'zoho_synced_at'),
    'punches', (select coalesce(json_agg(json_build_object('id', p.id, 'sub_id', p.sub_id, 'tech_id', p.tech_id, 'kind', p.kind, 'at', p.at,
        'break_min', p.break_min, 'note', p.note, 'lat', p.lat, 'lng', p.lng, 'acc', p.accuracy_m, 'source', p.source, 'edited', p.edited) order by p.at, p.id), '[]')
      from apexclock.punches p where p.at >= p_from - interval '1 day' and p.at < p_to + interval '1 day'),
    'tech_time', apexclock.tech_time_json(p_from - interval '1 day', p_to + interval '1 day', null),
    'open_tech_time', (select coalesce(json_agg(json_build_object('id', tt.id, 'tech_id', tt.tech_id, 'job', j.name, 'start_at', tt.start_at, 'lat', tt.lat, 'lng', tt.lng)), '[]')
      from apexclock.tech_time tt left join apexclock.jobs j on j.id = tt.job_id where tt.end_at is null),
    'shifts', apexclock.shifts_json(p_from - interval '1 day', p_to + interval '8 days', null, null),
    'capture_gps', (select value = 'true' from apexclock.settings where key = 'capture_gps'));
end $function$;
