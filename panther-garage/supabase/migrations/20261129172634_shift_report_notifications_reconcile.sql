-- Notify every active Boss once when an employee shift is submitted on sign-out.
-- The shift row and linked completed sales remain the authoritative report data.

create or replace function public.pgms_notify_shift_report_submitted()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invoice_count bigint;
  v_invoiced_total numeric;
  v_employee_name text;
  v_message text;
begin
  select count(*), coalesce(sum(s.total), 0)
    into v_invoice_count, v_invoiced_total
    from public.sales s
   where s.shift_id = new.id
     and s.status = 'COMPLETED';

  v_employee_name := coalesce(nullif(trim(new.employee_name), ''), 'Employee');
  v_message := v_employee_name || ' signed out at '
    || to_char(new.ended_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC. '
    || v_invoice_count::text || ' completed sale'
    || case when v_invoice_count = 1 then '' else 's' end
    || ' · invoiced RWF '
    || to_char(v_invoiced_total, 'FM999,999,999,990.00') || '.';

  perform public.notify_pgms_bosses(
    'Shift report submitted',
    v_message,
    'SHIFT_REPORT',
    'STAFF_SHIFT',
    new.id
  );
  return new;
end;
$$;

revoke all on function public.pgms_notify_shift_report_submitted() from public;
revoke all on function public.pgms_notify_shift_report_submitted() from anon;
revoke all on function public.pgms_notify_shift_report_submitted() from authenticated;

drop trigger if exists pgms_shift_report_submitted on public.staff_shifts;
create trigger pgms_shift_report_submitted
after update of ended_at on public.staff_shifts
for each row
when (old.ended_at is null and new.ended_at is not null)
execute function public.pgms_notify_shift_report_submitted();
