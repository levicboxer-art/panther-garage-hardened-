-- Mechanic designation, repair assignment guard, and Boss-only performance aggregate.
alter table public.profiles
  add column if not exists is_mechanic boolean not null default false;

create or replace function public.guard_repair_mechanic_assignment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Do not revalidate legacy assignments during unrelated updates (e.g. status changes).
  if tg_op = 'UPDATE' and new.assigned_to is not distinct from old.assigned_to then
    return new;
  end if;
  if new.assigned_to is not null and not exists (
    select 1 from public.profiles p
    where p.id = new.assigned_to and p.active = true and p.is_mechanic = true
  ) then
    raise exception 'Assigned employee must be an active designated mechanic';
  end if;
  return new;
end;
$$;

drop trigger if exists repair_jobs_mechanic_assignment_guard on public.repair_jobs;
create trigger repair_jobs_mechanic_assignment_guard
before insert or update of assigned_to on public.repair_jobs
for each row execute function public.guard_repair_mechanic_assignment();

-- Expose only the fields needed for mechanic selectors; ordinary staff profile
-- reads are intentionally limited to each employee's own profile.
create or replace function public.list_active_mechanics()
returns table(id uuid, full_name text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_pgms_staff() then raise exception 'Staff access required'; end if;
  return query
  select p.id, p.full_name
  from public.profiles p
  where p.active = true and p.is_mechanic = true
  order by p.full_name;
end;
$$;
revoke all on function public.list_active_mechanics() from public;
grant execute on function public.list_active_mechanics() to authenticated;

create or replace function public.guard_service_sale_mechanic()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_mechanic_name text;
begin
  if coalesce(new.service_performed, false) then
    v_mechanic_name := nullif(trim(new.mechanic_name), '');
    if v_mechanic_name is null or not exists (
      select 1 from public.profiles p
      where p.full_name = v_mechanic_name and p.active = true and p.is_mechanic = true
    ) then
      raise exception 'Service mechanic must be selected from the active designated mechanic roster';
    end if;
    new.mechanic_name := v_mechanic_name;
  else
    new.mechanic_name := null;
  end if;
  return new;
end;
$$;
drop trigger if exists sales_mechanic_roster_guard on public.sales;
create trigger sales_mechanic_roster_guard
before insert or update of service_performed, mechanic_name on public.sales
for each row execute function public.guard_service_sale_mechanic();

create or replace function public.mechanic_repair_performance(
  p_period_type text,
  p_period_start date
)
returns table(
  mechanic_id uuid,
  mechanic_name text,
  completed_job_count bigint,
  recorded_labour_fee numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_start timestamptz;
  v_end timestamptz;
begin
  if not public.is_pgms_boss() then raise exception 'Boss access required'; end if;
  if p_period_type not in ('day', 'month') or p_period_start is null then
    raise exception 'Invalid performance period';
  end if;
  if p_period_type = 'day' then
    v_start := (p_period_start::timestamp at time zone 'Africa/Kigali');
    v_end := ((p_period_start + 1)::timestamp at time zone 'Africa/Kigali');
  else
    v_start := (date_trunc('month', p_period_start::timestamp) at time zone 'Africa/Kigali');
    v_end := ((date_trunc('month', p_period_start::timestamp) + interval '1 month') at time zone 'Africa/Kigali');
  end if;
  return query
  select p.id, p.full_name,
    count(r.id)::bigint,
    coalesce(sum(r.labour_fee), 0)::numeric
  from public.profiles p
  left join public.repair_jobs r
    on r.assigned_to = p.id
    and r.status in ('READY', 'COLLECTED')
    and r.completed_at >= v_start
    and r.completed_at < v_end
  where p.active = true and p.is_mechanic = true
  group by p.id, p.full_name
  order by count(r.id) desc, coalesce(sum(r.labour_fee), 0) desc, p.full_name asc;
end;
$$;
revoke all on function public.mechanic_repair_performance(text, date) from public;
grant execute on function public.mechanic_repair_performance(text, date) to authenticated;
