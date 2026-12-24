-- Pay periods "opened" by an admin: coaches whose timesheet normally comes from attendance
-- can pick their own days and sessions for that period. Days already recorded in Attendance stay locked in.
create table if not exists public.payroll_open_periods (
  period_key text primary key check (period_key ~ '^\d{4}-\d{2}$'),
  opened_at  timestamptz not null default now()
);
alter table public.payroll_open_periods enable row level security;
drop policy if exists "open periods: read" on public.payroll_open_periods;
drop policy if exists "open periods: admin write" on public.payroll_open_periods;
create policy "open periods: read" on public.payroll_open_periods for select to authenticated using (true);
create policy "open periods: admin write" on public.payroll_open_periods
  for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.payroll_open_periods to authenticated, service_role;

-- December 2026 (Nov 30 – Dec 30): attendance was only taken on a couple of days
insert into public.payroll_open_periods (period_key) values ('2026-12') on conflict do nothing;
