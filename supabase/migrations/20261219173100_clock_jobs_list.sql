-- Manual inclusion in the planning Jobs list. Productivity records remain independent.
alter table apexclock.fy_job_budget
  add column if not exists jobs_listed boolean not null default false;

create or replace function public.clock_jobs_list(p_code text, p_job text, p_listed boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare err text := apexclock.admin_err(p_code);
begin
  if err is not null then return jsonb_build_object('error', err); end if;
  if p_job is null
    or p_job !~ '^(SG-[0-9]+|job:[0-9]+)$'
    or (
      not exists(select 1 from apexclock.fy_productivity_source where kind='orders' and source_key=p_job)
      and not exists(select 1 from apexclock.fy_productivity_source where kind='materials' and data->'codes'=jsonb_build_array(p_job))
      and not exists(select 1 from apexclock.jobs where zoho_number=p_job or 'job:'||id=p_job)
    )
  then return '{"error":"Unknown job."}'::jsonb; end if;

  insert into apexclock.fy_job_budget as b(job, jobs_listed)
  values(p_job, coalesce(p_listed, false))
  on conflict(job) do update set jobs_listed=excluded.jobs_listed;

  return jsonb_build_object('ok', true, 'listed', coalesce(p_listed, false));
end
$$;

revoke all on function public.clock_jobs_list(text,text,boolean) from public;
grant execute on function public.clock_jobs_list(text,text,boolean) to anon, authenticated;
