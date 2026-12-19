-- Job materials = everything bought for the job in Zoho (still in the warehouse or already delivered),
-- valued at landed cost. Only stock still physically in the warehouse ticks a job as "ready to schedule".
CREATE OR REPLACE FUNCTION apexclock.sync_jobs(p_jobs jsonb, p_with_stock boolean)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare j jsonb; n_new int := 0; n_upd int := 0; n_hidden int := 0; n_stock int := 0; n_mat int := 0; n_on int := 0; zn text; jid bigint; cur apexclock.jobs; st jsonb;
begin
  for j in select * from jsonb_array_elements(coalesce(p_jobs, '[]')) loop
    zn := left(trim(j->>'name'), 160);
    if coalesce(j->>'zoho_id', '') = '' or coalesce(zn, '') = '' then continue; end if;
    select * into cur from apexclock.jobs where zoho_id = j->>'zoho_id';
    update apexclock.jobs set zoho_total = nullif(j->>'total', '')::numeric where zoho_id = j->>'zoho_id';
    if cur.id is null then
      select id into jid from apexclock.jobs where lower(name) = lower(zn);
      if jid is not null then
        update apexclock.jobs set zoho_id = j->>'zoho_id', zoho_number = j->>'number', zoho_name = zn where id = jid;
        n_upd := n_upd + 1;
      else
        insert into apexclock.jobs(name, zoho_id, zoho_number, zoho_name, active, zoho_total) values (zn, j->>'zoho_id', j->>'number', zn, false, nullif(j->>'total', '')::numeric);
        n_new := n_new + 1;
      end if;
    elsif cur.zoho_name is distinct from zn or cur.zoho_number is distinct from j->>'number' then
      update apexclock.jobs set zoho_name = zn, zoho_number = j->>'number',
        name = case when cur.name = coalesce(cur.zoho_name, cur.name) and not exists (select 1 from apexclock.jobs x where x.name = zn and x.id <> cur.id) then zn else cur.name end
        where id = cur.id;
      n_upd := n_upd + 1;
    end if;
    if p_with_stock then
      st := j->'stock';
      if st is not null and jsonb_array_length(coalesce(st->'items', '[]')) > 0 then
        update apexclock.jobs set stock_value = nullif(st->>'value', '')::numeric, stock_items = st->'items', stock_at = now() where zoho_id = j->>'zoho_id';
        n_mat := n_mat + 1;
        if coalesce((st->>'in_stock')::boolean, true) then
          -- physical stock for this sales order / quote: tick the job so it can be scheduled
          update apexclock.jobs set active = true where zoho_id = j->>'zoho_id' and not active;
          get diagnostics n_on = row_count;
          n_stock := n_stock + 1;
        end if;
      else
        update apexclock.jobs set stock_value = null, stock_items = '[]'::jsonb, stock_at = now() where zoho_id = j->>'zoho_id';
      end if;
    end if;
  end loop;
  update apexclock.jobs set active = false
   where zoho_id is not null and active
     and zoho_id not in (select x->>'zoho_id' from jsonb_array_elements(coalesce(p_jobs, '[]')) x where coalesce(x->>'zoho_id', '') <> '');
  get diagnostics n_hidden = row_count;
  insert into apexclock.settings(key, value) values ('zoho_synced_at', now()::text) on conflict (key) do update set value = excluded.value;
  return json_build_object('added', n_new, 'updated', n_upd, 'hidden', n_hidden, 'open', jsonb_array_length(coalesce(p_jobs, '[]')),
    'in_stock', case when p_with_stock then n_stock end, 'with_materials', case when p_with_stock then n_mat end);
end $function$;
