-- Remove the old single-group sessions (Tier 3 B, Tier 2 A, …). Any attendance marked on one
-- moves to the combined session it belongs to; if the coach already has that one that day, it's dropped.
drop table if exists pg_temp.old_map;
create temporary table old_map (old_name text, new_name text);
insert into old_map values
  ('Tier 3 B', 'Tier 3 & Tier 2 Beginner'), ('Tier 2 B', 'Tier 3 & Tier 2 Beginner'),
  ('Tier 3 A', 'Tier 3 & Tier 2 Advanced'), ('Tier 2 A', 'Tier 3 & Tier 2 Advanced'),
  ('Tier 1 A', 'Tier 1'), ('Tier 1 B', 'Tier 1');

insert into public.session_attendance (session_id, employee_id, work_date, hours)
select n.id, a.employee_id, a.work_date, n.hours
from public.session_attendance a
join public.training_sessions o on o.id = a.session_id
join old_map m on m.old_name = o.name
join public.training_sessions n on n.name = m.new_name
on conflict (session_id, employee_id, work_date) do nothing;

delete from public.session_attendance
where session_id in (select t.id from public.training_sessions t join old_map m on m.old_name = t.name);
delete from public.training_sessions where name in (select old_name from old_map);
drop table old_map;
