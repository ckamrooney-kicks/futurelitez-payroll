-- Session names show the groups, as coaches know them
update public.training_sessions set name = 'Tier 3 & Tier 2 Beginner' where name = 'Session 1 · Tier 3 + Tier 2 Beginner';
update public.training_sessions set name = 'Tier 3 & Tier 2 Advanced' where name = 'Session 2 · Tier 3 + Tier 2 Advanced';
update public.training_sessions set name = 'Tier 1'                   where name = 'Session 3 · Tier 1 Beginner + Advanced';
