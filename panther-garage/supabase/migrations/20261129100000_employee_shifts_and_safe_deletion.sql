-- Source-history migration for the employee shift and safe-deactivation release.
-- Production inspection confirmed the employee-shift schema is already applied under
-- migration 027_employee_shift_sessions / 20261124100908. This file is intentionally
-- not applied automatically and contains only additive, idempotent safeguards for
-- installations that have not yet received the equivalent shift objects.

create or replace function public.deactivate_employee_safely(p_employee_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  caller_role text;
  changed integer;
begin
  select role into caller_role
  from public.profiles
  where id = auth.uid() and active = true;

  if caller_role is distinct from 'BOSS' then
    raise exception 'Only an active BOSS can deactivate employees.' using errcode = '42501';
  end if;

  update public.profiles
     set active = false
   where id = p_employee_id
     and role = 'EMPLOYEE'
     and id <> auth.uid();

  get diagnostics changed = row_count;
  return changed = 1;
end;
$$;

revoke all on function public.deactivate_employee_safely(uuid) from public;
grant execute on function public.deactivate_employee_safely(uuid) to authenticated;
