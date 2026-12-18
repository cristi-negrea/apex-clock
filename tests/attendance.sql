-- Synthetic fixtures. This script always rolls back.
begin;
insert into apexclock.techs(id,name) values(-88221,'Clock QA');
insert into apexclock.subs(id,name) values(-88221,'Clock QA');
insert into apexclock.jobs(id,name) overriding system value values(-88221,'QA first'),(-88222,'QA second');
insert into apexclock.shifts(id,tech_id,job_id,starts_at,ends_at,published) overriding system value values
(-88221,-88221,-88221,'2031-01-06 07:00-05','2031-01-06 13:00-05',true),
(-88222,-88221,-88222,'2031-01-06 13:00-05','2031-01-06 16:00-05',true);
insert into apexclock.tech_time(id,tech_id,job_id,start_at,end_at) overriding system value values
(-88221,-88221,-88221,'2031-01-06 07:00-05','2031-01-06 10:00-05'),
(-88222,-88221,-88222,'2031-01-06 10:00-05','2031-01-06 16:00-05');
do $$
begin
 perform apexclock.allocate_lunch('tech',-88221,'2031-01-06');
 if (select break_min from apexclock.tech_time where id=-88221)<>60 then raise exception 'scheduled priority'; end if;
 update apexclock.shifts set ends_at='2031-01-06 10:00-05' where id=-88221;
 perform apexclock.allocate_lunch('tech',-88221,'2031-01-06');
 if (select count(*) from apexclock.tech_time where tech_id=-88221 and break_min=30)<>2 then raise exception 'tie'; end if;
 update apexclock.tech_time set end_at='2031-01-06 12:00-05' where id=-88222;
 if apexclock.allocate_lunch('tech',-88221,'2031-01-06')<>0 then raise exception 'short'; end if;
end $$;
insert into apexclock.punches(id,sub_id,tech_id,kind,at) values(-88220,-88221,-88221,'in','2031-01-06 07:00-05'),(-88221,-88221,-88221,'out','2031-01-06 16:00-05');
do $$ begin
 if apexclock.allocate_lunch('sub',-88221,'2031-01-06')<>60 then raise exception 'sub'; end if;
end $$;
select 'passed' result;
rollback;
