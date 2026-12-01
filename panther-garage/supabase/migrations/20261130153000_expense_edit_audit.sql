drop policy if exists "staff insert expenses" on public.garage_expenses;
create policy "staff insert own expenses" on public.garage_expenses for insert to authenticated
  with check (
    public.is_pgms_staff()
    and recorded_by = (select auth.uid())
    and (
      (public.is_pgms_boss() and status='APPROVED' and approved_by=(select auth.uid()) and approved_at is not null)
      or (not public.is_pgms_boss() and status='PENDING' and approved_by is null and approved_at is null)
    )
  );

create table if not exists public.garage_expense_edit_audit (
  id uuid primary key default gen_random_uuid(),
  expense_id uuid not null references public.garage_expenses(id),
  actor_id uuid not null references public.profiles(id),
  before_data jsonb not null,
  after_data jsonb not null,
  created_at timestamptz not null default now()
);
create index if not exists garage_expense_edit_audit_expense_idx
  on public.garage_expense_edit_audit(expense_id, created_at desc);
alter table public.garage_expense_edit_audit enable row level security;
drop policy if exists "boss reads expense edit audit" on public.garage_expense_edit_audit;
create policy "boss reads expense edit audit" on public.garage_expense_edit_audit
  for select to authenticated using (public.is_pgms_boss());
grant select on public.garage_expense_edit_audit to authenticated;
revoke insert, update, delete on public.garage_expense_edit_audit from anon, authenticated;

create or replace function public.guard_garage_expense_recorded_timestamp()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.created_at := clock_timestamp();
  else
    new.created_at := old.created_at;
  end if;
  return new;
end; $$;
drop trigger if exists garage_expenses_recorded_timestamp_guard on public.garage_expenses;
create trigger garage_expenses_recorded_timestamp_guard
  before insert or update of created_at on public.garage_expenses
  for each row execute function public.guard_garage_expense_recorded_timestamp();

create or replace function public.prevent_expense_edit_audit_mutation()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  raise exception 'Expense edit history is immutable';
end; $$;
drop trigger if exists garage_expense_edit_audit_immutable on public.garage_expense_edit_audit;
create trigger garage_expense_edit_audit_immutable
  before update or delete on public.garage_expense_edit_audit
  for each row execute function public.prevent_expense_edit_audit_mutation();

create or replace function public.edit_garage_expense(
  p_expense_id uuid,
  p_amount numeric,
  p_expense_date date,
  p_category text,
  p_description text,
  p_payment_method text,
  p_reference text default null
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_before jsonb;
  v_after jsonb;
begin
  if not public.is_pgms_boss() then raise exception 'Only active BOSS users can edit expenses'; end if;
  if p_amount is null or p_amount <= 0 or p_amount > 100000000 then raise exception 'Invalid positive expense amount'; end if;
  if p_expense_date is null then raise exception 'Expense date is required'; end if;
  if nullif(trim(p_category), '') is null or char_length(trim(p_category)) > 100 then raise exception 'Invalid expense category'; end if;
  if nullif(trim(p_description), '') is null or char_length(trim(p_description)) > 1000 then raise exception 'Invalid expense description'; end if;
  if p_payment_method not in ('CASH','MOBILE_MONEY','BANK_TRANSFER','CARD') then raise exception 'Invalid expense payment method'; end if;
  if p_reference is not null and char_length(trim(p_reference)) > 200 then raise exception 'Expense reference is too long'; end if;

  select jsonb_build_object('amount', amount, 'expense_date', expense_date, 'category', category,
    'description', description, 'payment_method', payment_method, 'reference', reference)
    into v_before from public.garage_expenses where id = p_expense_id for update;
  if not found then raise exception 'Expense not found'; end if;
  update public.garage_expenses set amount=p_amount, expense_date=p_expense_date,
    category=trim(p_category), description=trim(p_description), payment_method=p_payment_method,
    reference=nullif(trim(p_reference), '') where id=p_expense_id;
  select jsonb_build_object('amount', amount, 'expense_date', expense_date, 'category', category,
    'description', description, 'payment_method', payment_method, 'reference', reference)
    into v_after from public.garage_expenses where id=p_expense_id;
  insert into public.garage_expense_edit_audit(expense_id, actor_id, before_data, after_data)
    values(p_expense_id, auth.uid(), v_before, v_after);
  insert into public.audit_logs(actor_id, action, entity_type, entity_id, before_data, after_data)
    values(auth.uid(), 'EXPENSE_EDITED', 'garage_expense', p_expense_id, v_before, v_after);
end; $$;
revoke all on function public.edit_garage_expense(uuid,numeric,date,text,text,text,text) from public;
grant execute on function public.edit_garage_expense(uuid,numeric,date,text,text,text,text) to authenticated;
