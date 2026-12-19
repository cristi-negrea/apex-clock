-- One month of a staff member's own hours, for the Timesheets "Month" view in the staff app.
-- Covers from the Monday on or before the 1st (so weekly overtime is counted correctly) to the month end.
-- Also returns the overtime rule (settings 'labour': ot_week, ot_day). Staff can only read their own data.
create or replace function public.clock_staff_history(p_token text, p_month date)
returns jsonb
language plpgsql security definer set search_path='' as $$
declare s apexclock.sessions; m0 date; m1 date; f0 date; lab jsonb;
begin
  s := apexclock.sess(p_token);
  if s.token_hash is null then return jsonb_build_object('error','signed_out'); end if;
  m0 := date_trunc('month', coalesce(p_month, (now() at time zone 'America/Cayman')::date))::date;
  if m0 < (date_trunc('month', now() at time zone 'America/Cayman') - interval '24 months')::date
     or m0 > (now() at time zone 'America/Cayman')::date then
    return jsonb_build_object('error','bad_month');
  end if;
  m1 := (m0 + interval '1 month')::date;
  f0 := m0 - ((extract(isodow from m0)::int) - 1);
  select value::jsonb into lab from apexclock.settings where key = 'labour';
  lab := '{"ot_week":45,"ot_day":0}'::jsonb || coalesce(lab, '{}'::jsonb);
  return jsonb_build_object(
    'kind', s.kind, 'id', s.person_id, 'from', f0, 'month', m0,
    'labour', jsonb_build_object('ot_week', lab->'ot_week', 'ot_day', lab->'ot_day'),
    'entries', case when s.kind = 'tech' then apexclock.tech_time_json(f0::timestamp at time zone 'America/Cayman', m1::timestamp at time zone 'America/Cayman', s.person_id)::jsonb else '[]'::jsonb end,
    'punches', case when s.kind = 'sub' then (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'sub_id', p.sub_id, 'tech_id', p.tech_id, 'kind', p.kind, 'at', p.at,
                  'break_min', p.break_min, 'note', p.note, 'edited', p.edited) order by p.at, p.id), '[]')
                from apexclock.punches p where p.sub_id = s.person_id
                  and p.at >= f0::timestamp at time zone 'America/Cayman' - interval '1 day'
                  and p.at < m1::timestamp at time zone 'America/Cayman' + interval '1 day') else '[]'::jsonb end,
    'tech_names', (select coalesce(jsonb_object_agg(id, name), '{}') from apexclock.techs),
    'shifts', apexclock.shifts_json(f0::timestamp at time zone 'America/Cayman', m1::timestamp at time zone 'America/Cayman', s.kind, s.person_id)::jsonb,
    'requests', coalesce((select jsonb_agg(jsonb_build_object('day', workday, 'resolved', resolved, 'detail', detail) order by id desc)
                from apexclock.attendance_events where person = s.person_id and role = s.kind and action = 'request' and workday >= f0 and workday < m1), '[]'));
end $$;
revoke all on function public.clock_staff_history(text, date) from public;
grant execute on function public.clock_staff_history(text, date) to anon, authenticated;
