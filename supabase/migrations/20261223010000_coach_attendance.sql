-- Coach attendance per training session.
-- Admins and people with attendance access (Ckameron, Demitri, Parsa) mark which coaches ran each session.
-- For coaches whose timesheet comes from attendance (Gage, Jeremiah, Aravind…), those dates and sessions
-- are locked into their timesheet: at the end of the month they review and submit.
-- Safe to run more than once.

alter table public.employees
  add column if not exists attendance_access boolean not null default false,
  add column if not exists attendance_tracked boolean not null default false;
comment on column public.employees.attendance_access is 'Can record coach attendance (admins always can).';
comment on column public.employees.attendance_tracked is 'Timesheet is built from recorded session attendance (dates, sessions and hours are locked).';

-- Every current coach starts out tracked; admins can change this per person in Employees.
do $$ begin
  if not exists (select 1 from public.employees where attendance_tracked) then
    update public.employees set attendance_tracked = true where role = 'coach' and not attendance_access;
  end if;
end $$;

create or replace function public.can_take_attendance()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.employees
    where email = lower(auth.jwt() ->> 'email') and active
      and (role = 'admin' or attendance_access)
  )
$$;

-- Coaches shown on the attendance screen: names and days only (no pay rates)
drop function if exists public.attendance_roster();
create function public.attendance_roster()
returns table (id uuid, full_name text, workdays smallint[])
language sql stable security definer set search_path = public as $$
  select e.id, e.full_name, e.workdays
  from public.employees e
  where public.can_take_attendance() and e.active and e.attendance_tracked
  order by e.full_name
$$;

-- The sessions that run each week (admins manage them in Settings → Sessions)
create table if not exists public.training_sessions (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (length(trim(name)) between 1 and 60),
  weekdays   smallint[] not null default '{}' check (weekdays <@ array[0,1,2,3,4,5,6]::smallint[]),
  hours      numeric(4,2) not null default 1 check (hours > 0 and hours <= 12),
  sort       int not null default 0,
  active     boolean not null default true,
  created_at timestamptz not null default now()
);

-- Starting list, matching the groups in the Check-in app. Set real days and lengths in Settings → Sessions.
insert into public.training_sessions (name, weekdays, hours, sort)
select v.name, '{1,2,3,4,5}'::smallint[], 1, v.sort
from (values ('Tier 3 B', 1), ('Tier 2 B', 2), ('Tier 2 A', 3), ('Tier 3 A', 4), ('Tier 1 A', 5), ('Tier 1 B', 6)) as v(name, sort)
where not exists (select 1 from public.training_sessions);

-- One row = this coach ran this session on this date
create table if not exists public.session_attendance (
  id           uuid primary key default gen_random_uuid(),
  session_id   uuid not null references public.training_sessions(id) on delete restrict,
  employee_id  uuid not null references public.employees(id) on delete cascade,
  work_date    date not null,
  hours        numeric(4,2) not null check (hours > 0 and hours <= 12),  -- session length at the time, kept for history
  recorded_by  uuid references public.employees(id) on delete set null,
  recorded_at  timestamptz not null default now(),
  unique (session_id, employee_id, work_date)
);
create index if not exists session_attendance_date_idx on public.session_attendance (work_date);
create index if not exists session_attendance_emp_idx on public.session_attendance (employee_id, work_date);

create or replace function public.stamp_session_attendance()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.recorded_by := public.current_employee_id();
  new.recorded_at := now();
  return new;
end $$;

drop trigger if exists session_attendance_stamp on public.session_attendance;
create trigger session_attendance_stamp
  before insert or update on public.session_attendance
  for each row execute function public.stamp_session_attendance();

alter table public.training_sessions enable row level security;
alter table public.session_attendance enable row level security;

-- Session names and lengths: anyone signed in can read (coaches see them on their timesheet); admins edit
drop policy if exists "sessions: read" on public.training_sessions;
drop policy if exists "sessions: admin write" on public.training_sessions;
create policy "sessions: read" on public.training_sessions
  for select to authenticated using (true);
create policy "sessions: admin write" on public.training_sessions
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Attendance: attendance takers read and write everything; a coach can read only their own
drop policy if exists "session attendance: read" on public.session_attendance;
drop policy if exists "session attendance: insert" on public.session_attendance;
drop policy if exists "session attendance: update" on public.session_attendance;
drop policy if exists "session attendance: delete" on public.session_attendance;
create policy "session attendance: read" on public.session_attendance
  for select to authenticated using (public.can_take_attendance() or employee_id = public.current_employee_id());
create policy "session attendance: insert" on public.session_attendance
  for insert to authenticated with check (public.can_take_attendance());
create policy "session attendance: update" on public.session_attendance
  for update to authenticated using (public.can_take_attendance()) with check (public.can_take_attendance());
create policy "session attendance: delete" on public.session_attendance
  for delete to authenticated using (public.can_take_attendance());

grant select, insert, update, delete on public.training_sessions, public.session_attendance to authenticated, service_role;
grant execute on function public.can_take_attendance(), public.attendance_roster() to authenticated, service_role;
