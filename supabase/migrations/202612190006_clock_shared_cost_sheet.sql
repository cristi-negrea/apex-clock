-- Keep staff payloads unchanged. Admin views use the same order sheet as Productivity,
-- falling back to the legacy job attachment without copying or modifying history.
CREATE OR REPLACE FUNCTION apexclock.jobs_json(p_all boolean)
 RETURNS json
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select coalesce(json_agg(json_build_object('id', id, 'name', name, 'active', active, 'description', description,
    'zoho_id', zoho_id, 'zoho_number', zoho_number, 'zoho_name', zoho_name, 'zoho_total', zoho_total, 'calc', calc,
    'stock_value', stock_value, 'stock_items', stock_items, 'stock_at', stock_at, 'estimate', case when p_all then coalesce(
      (select b.sheet from apexclock.fy_job_budget b where b.job = jobs.zoho_number), estimate)
      else estimate end) order by name), '[]')
  from apexclock.jobs where p_all or active
$function$;

CREATE OR REPLACE FUNCTION public.clock_admin_save_job_estimate(p_code text, p_id bigint, p_estimate jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare e text := apexclock.admin_err(p_code); so text;
begin
  if e is not null then return json_build_object('error', e); end if;
  select zoho_number into so from apexclock.jobs where id=p_id for update;
  if not found then return json_build_object('error','not_found'); end if;
  if p_estimate is null or p_estimate='{}'::jsonb then
    -- An explicit removal clears both sources so an old file cannot reappear.
    update apexclock.fy_job_budget set sheet=null where job=so and sheet is not null;
    update apexclock.jobs set estimate=null where id=p_id;
  elsif so ~ '^SG-[0-9]+$' then
    if not (p_estimate ? 'sheets') then return json_build_object('error','Invalid sheet'); end if;
    return public.clock_fy_budget(p_code,so,p_estimate)::json;
  else
    update apexclock.jobs set estimate=p_estimate where id=p_id;
  end if;
  return json_build_object('ok', true);
end $function$;
