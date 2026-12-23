-- FuturElitez runs 3 sessions a day, each with two groups together:
--   1) Tier 3 Beginner + Tier 2 Beginner   2) Tier 3 Advanced + Tier 2 Advanced   3) Tier 1 Beginner + Advanced
-- Replaces the 6 single-group sessions. A group that already has attendance is hidden, not deleted.

delete from public.training_sessions s
where s.name in ('Tier 3 B', 'Tier 2 B', 'Tier 2 A', 'Tier 3 A', 'Tier 1 A', 'Tier 1 B')
  and not exists (select 1 from public.session_attendance a where a.session_id = s.id);

update public.training_sessions set active = false
where name in ('Tier 3 B', 'Tier 2 B', 'Tier 2 A', 'Tier 3 A', 'Tier 1 A', 'Tier 1 B');

insert into public.training_sessions (name, weekdays, hours, sort)
select v.name, '{1,2,3,4,5}'::smallint[], 1, v.sort
from (values
  ('Session 1 · Tier 3 + Tier 2 Beginner', 1),
  ('Session 2 · Tier 3 + Tier 2 Advanced', 2),
  ('Session 3 · Tier 1 Beginner + Advanced', 3)
) as v(name, sort)
where not exists (select 1 from public.training_sessions t where t.name = v.name);
