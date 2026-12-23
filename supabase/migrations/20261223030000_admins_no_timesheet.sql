-- Ckameron, Parsa and Demitri are admins: they record attendance and run payroll, and don't submit timesheets.
update public.employees set role = 'admin'
where active and full_name ilike 'demitri%';

-- Admins are never on the attendance roster as coaches being paid from attendance
update public.employees set attendance_tracked = false where role = 'admin';
