-- Gab does back-office work, not coaching: she isn't marked in Attendance
-- and fills in her own timesheet days as before.
update public.employees set attendance_tracked = false
where full_name ilike 'gab%' and role <> 'admin';
