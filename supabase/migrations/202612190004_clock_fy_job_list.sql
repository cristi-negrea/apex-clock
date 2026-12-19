-- Productivity job list: by default only jobs with a cost sheet are listed.
-- listed = true adds a job by hand, false removes it, null follows the cost sheet rule.
alter table apexclock.fy_job_budget add column listed boolean;

create function public.clock_fy_list(p_code text,p_job text,p_listed boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare err text:=apexclock.admin_err(p_code);
begin
 if err is not null then return jsonb_build_object('error',err); end if;
 if p_job is null or p_job !~ '^(SG-[0-9]+|job:[0-9]+)$'
  or not exists(select 1 from apexclock.fy_productivity_source where kind='orders' and source_key=p_job)
  and not exists(select 1 from apexclock.fy_productivity_source where kind='materials' and data->'codes'=jsonb_build_array(p_job))
  and not exists(select 1 from apexclock.jobs where zoho_number=p_job or 'job:'||id=p_job)
  then return '{"error":"Unknown job."}'; end if;
 insert into apexclock.fy_job_budget as b(job,listed) values(p_job,p_listed)
 on conflict(job) do update set listed=excluded.listed;
 return jsonb_build_object('ok',true,'listed',p_listed);
end $$;
revoke all on function public.clock_fy_list(text,text,boolean) from public;
grant execute on function public.clock_fy_list(text,text,boolean) to anon,authenticated;
