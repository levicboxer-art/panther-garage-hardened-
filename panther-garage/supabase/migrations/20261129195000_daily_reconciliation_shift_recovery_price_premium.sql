-- Daily reconciliation review, audited stale-shift recovery, and above-list sale pricing.
-- Additive only: existing sales, inventory, attendance and shift history is preserved.

-- Preserve the listed price at checkout. Existing rows intentionally remain NULL because
-- the product's current listed price is not reliable evidence of its historical price.
alter table public.sale_items
  add column if not exists catalog_unit_price numeric(14,2);

alter table public.staff_shifts
  add column if not exists closure_kind text not null default 'EMPLOYEE_SIGN_OUT';

alter table public.staff_shifts
  drop constraint if exists staff_shifts_closure_kind_check;
alter table public.staff_shifts
  add constraint staff_shifts_closure_kind_check
  check (closure_kind in ('EMPLOYEE_SIGN_OUT','SUPERVISOR_RECOVERY'));

create table if not exists public.staff_shift_resolution_audit (
  id uuid primary key default gen_random_uuid(),
  shift_id uuid not null references public.staff_shifts(id) on delete restrict,
  employee_id uuid not null references public.profiles(id) on delete restrict,
  supervisor_id uuid not null references public.profiles(id) on delete restrict,
  supervisor_name text not null,
  action text not null check (action = 'STALE_SHIFT_SUPERVISOR_CLOSE'),
  reason text not null check (length(trim(reason)) between 10 and 1000),
  recorded_at timestamptz not null default clock_timestamp(),
  before_data jsonb not null,
  after_data jsonb not null
);
create index if not exists staff_shift_resolution_audit_shift_idx
  on public.staff_shift_resolution_audit(shift_id, recorded_at desc);
alter table public.staff_shift_resolution_audit enable row level security;
drop policy if exists "Boss reads shift resolution audit" on public.staff_shift_resolution_audit;
create policy "Boss reads shift resolution audit" on public.staff_shift_resolution_audit
  for select to authenticated using (public.is_pgms_boss());
revoke all on public.staff_shift_resolution_audit from public, anon, authenticated;
grant select on public.staff_shift_resolution_audit to authenticated;

create table if not exists public.daily_reconciliation_reviews (
  id uuid primary key default gen_random_uuid(),
  business_date date not null unique,
  status text not null default 'DRAFT' check (status in ('DRAFT','SIGNED_OFF')),
  cash_counted numeric(14,2),
  mobile_money_counted numeric(14,2),
  cash_variance_explanation text,
  mobile_money_variance_explanation text,
  notes text,
  reviewed_by uuid not null references public.profiles(id) on delete restrict,
  reviewed_at timestamptz not null default clock_timestamp(),
  signed_off_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  check (cash_counted is null or cash_counted >= 0),
  check (mobile_money_counted is null or mobile_money_counted >= 0),
  check ((status = 'DRAFT' and signed_off_at is null) or (status = 'SIGNED_OFF' and signed_off_at is not null))
);
create index if not exists daily_reconciliation_reviews_date_idx
  on public.daily_reconciliation_reviews(business_date desc);
alter table public.daily_reconciliation_reviews enable row level security;
drop policy if exists "Boss reads daily reconciliation reviews" on public.daily_reconciliation_reviews;
create policy "Boss reads daily reconciliation reviews" on public.daily_reconciliation_reviews
  for select to authenticated using (public.is_pgms_boss());
revoke all on public.daily_reconciliation_reviews from public, anon, authenticated;
grant select on public.daily_reconciliation_reviews to authenticated;

create table if not exists public.daily_reconciliation_refunds (
  id uuid primary key default gen_random_uuid(),
  review_id uuid not null references public.daily_reconciliation_reviews(id) on delete restrict,
  payment_method text not null check (payment_method in ('CASH','MOBILE_MONEY')),
  amount numeric(14,2) not null check (amount > 0),
  reference text,
  reason text not null check (length(trim(reason)) between 10 and 1000),
  recorded_by uuid not null references public.profiles(id) on delete restrict,
  recorded_at timestamptz not null default clock_timestamp()
);
create index if not exists daily_reconciliation_refunds_review_idx
  on public.daily_reconciliation_refunds(review_id, recorded_at);
alter table public.daily_reconciliation_refunds enable row level security;
drop policy if exists "Boss reads reconciliation refunds" on public.daily_reconciliation_refunds;
create policy "Boss reads reconciliation refunds" on public.daily_reconciliation_refunds
  for select to authenticated using (exists (
    select 1 from public.daily_reconciliation_reviews r
    where r.id = review_id and public.is_pgms_boss()
  ));
revoke all on public.daily_reconciliation_refunds from public, anon, authenticated;
grant select on public.daily_reconciliation_refunds to authenticated;

create table if not exists public.daily_reconciliation_stock_counts (
  id uuid primary key default gen_random_uuid(),
  review_id uuid not null references public.daily_reconciliation_reviews(id) on delete restrict,
  product_id uuid not null references public.products(id) on delete restrict,
  product_name text not null,
  sku text,
  expected_quantity integer not null,
  counted_quantity integer not null check (counted_quantity >= 0),
  variance integer not null,
  explanation text,
  counted_by uuid not null references public.profiles(id) on delete restrict,
  counted_at timestamptz not null default clock_timestamp(),
  unique (review_id, product_id),
  check ((variance = 0) or length(trim(coalesce(explanation,''))) >= 10)
);
create index if not exists daily_reconciliation_counts_review_idx
  on public.daily_reconciliation_stock_counts(review_id, product_name);
alter table public.daily_reconciliation_stock_counts enable row level security;
drop policy if exists "Boss reads reconciliation stock counts" on public.daily_reconciliation_stock_counts;
create policy "Boss reads reconciliation stock counts" on public.daily_reconciliation_stock_counts
  for select to authenticated using (exists (
    select 1 from public.daily_reconciliation_reviews r
    where r.id = review_id and public.is_pgms_boss()
  ));
revoke all on public.daily_reconciliation_stock_counts from public, anon, authenticated;
grant select on public.daily_reconciliation_stock_counts to authenticated;

create table if not exists public.daily_reconciliation_audit (
  id uuid primary key default gen_random_uuid(),
  review_id uuid not null references public.daily_reconciliation_reviews(id) on delete restrict,
  business_date date not null,
  actor_id uuid not null references public.profiles(id) on delete restrict,
  action text not null check (action in ('DRAFT_CREATED','DRAFT_UPDATED','SIGNED_OFF')),
  before_state jsonb,
  after_state jsonb not null,
  recorded_at timestamptz not null default clock_timestamp()
);
create index if not exists daily_reconciliation_audit_review_idx
  on public.daily_reconciliation_audit(review_id, recorded_at desc);
alter table public.daily_reconciliation_audit enable row level security;
drop policy if exists "Boss reads reconciliation audit" on public.daily_reconciliation_audit;
create policy "Boss reads reconciliation audit" on public.daily_reconciliation_audit
  for select to authenticated using (public.is_pgms_boss());
revoke all on public.daily_reconciliation_audit from public, anon, authenticated;
grant select on public.daily_reconciliation_audit to authenticated;

create or replace function public.pgms_reconciliation_audit_immutable()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  raise exception 'Audit history is append-only';
end;
$$;
revoke all on function public.pgms_reconciliation_audit_immutable() from public, anon, authenticated;
drop trigger if exists staff_shift_resolution_audit_immutable on public.staff_shift_resolution_audit;
create trigger staff_shift_resolution_audit_immutable
before update or delete on public.staff_shift_resolution_audit
for each row execute function public.pgms_reconciliation_audit_immutable();
drop trigger if exists daily_reconciliation_audit_immutable on public.daily_reconciliation_audit;
create trigger daily_reconciliation_audit_immutable
before update or delete on public.daily_reconciliation_audit
for each row execute function public.pgms_reconciliation_audit_immutable();

create or replace function public.recover_stale_employee_shift(p_shift_id uuid, p_reason text)
returns public.staff_shifts
language plpgsql security definer set search_path = '' as $$
declare
  v_before public.staff_shifts%rowtype;
  v_after public.staff_shifts%rowtype;
  v_supervisor_name text;
begin
  if auth.uid() is null or not public.is_pgms_boss() then
    raise exception 'Only an active Boss may recover a stale employee shift';
  end if;
  if p_shift_id is null or length(trim(coalesce(p_reason,''))) < 10 or length(trim(p_reason)) > 1000 then
    raise exception 'Enter a reason between 10 and 1000 characters';
  end if;
  select * into v_before from public.staff_shifts where id = p_shift_id for update;
  if not found then raise exception 'Shift not found'; end if;
  if v_before.ended_at is not null then raise exception 'This shift is already closed'; end if;
  if v_before.started_at > clock_timestamp() - interval '12 hours' then
    raise exception 'Only shifts open for at least 12 hours can be recovered';
  end if;
  select coalesce(nullif(trim(full_name),''),'Boss') into v_supervisor_name
    from public.profiles where id = auth.uid() and active = true and role = 'BOSS';
  if not found then raise exception 'Active Boss profile not found'; end if;

  update public.staff_shifts
     set ended_at = clock_timestamp(), ended_by = auth.uid(), closure_kind = 'SUPERVISOR_RECOVERY'
   where id = p_shift_id and ended_at is null
   returning * into v_after;
  if not found then raise exception 'Shift was closed by another action; refresh and review it'; end if;

  insert into public.staff_shift_resolution_audit(
    shift_id, employee_id, supervisor_id, supervisor_name, action, reason, before_data, after_data
  ) values (
    v_after.id, v_after.employee_id, auth.uid(), v_supervisor_name, 'STALE_SHIFT_SUPERVISOR_CLOSE',
    trim(p_reason), to_jsonb(v_before), to_jsonb(v_after)
  );
  return v_after;
end;
$$;
revoke all on function public.recover_stale_employee_shift(uuid,text) from public, anon;
grant execute on function public.recover_stale_employee_shift(uuid,text) to authenticated;

create or replace function public.save_daily_reconciliation(
  p_business_date date,
  p_cash_counted numeric,
  p_mobile_money_counted numeric,
  p_cash_variance_explanation text,
  p_mobile_money_variance_explanation text,
  p_refunds jsonb,
  p_stock_counts jsonb,
  p_notes text,
  p_sign_off boolean default false
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_status text;
  v_before jsonb;
  v_after jsonb;
  v_action text;
  v_start timestamptz;
  v_end timestamptz;
  v_expected_cash numeric(14,2);
  v_expected_mobile numeric(14,2);
  v_refund_cash numeric(14,2) := 0;
  v_refund_mobile numeric(14,2) := 0;
  v_entry jsonb;
  v_method text;
  v_amount numeric(14,2);
  v_reason text;
  v_refund_reference text;
  v_product_id uuid;
  v_product_name text;
  v_sku text;
  v_counted integer;
  v_expected integer;
  v_variance integer;
  v_count_reason text;
  v_current integer;
  v_future integer;
  v_count_total integer;
begin
  if auth.uid() is null or not public.is_pgms_boss() then
    raise exception 'Only an active Boss may review daily reconciliation';
  end if;
  if p_business_date is null or p_business_date > (clock_timestamp() at time zone 'Africa/Kigali')::date then
    raise exception 'Choose a valid business date that is not in the future';
  end if;
  if p_cash_counted is not null and (p_cash_counted < 0 or p_cash_counted > 1000000000) then raise exception 'Cash count is invalid'; end if;
  if p_mobile_money_counted is not null and (p_mobile_money_counted < 0 or p_mobile_money_counted > 1000000000) then raise exception 'Mobile-money count is invalid'; end if;
  if jsonb_typeof(coalesce(p_refunds,'[]'::jsonb)) is distinct from 'array' or jsonb_array_length(coalesce(p_refunds,'[]'::jsonb)) > 100 then
    raise exception 'Refund entries must be a list of at most 100 rows';
  end if;
  if jsonb_typeof(coalesce(p_stock_counts,'[]'::jsonb)) is distinct from 'array' or jsonb_array_length(coalesce(p_stock_counts,'[]'::jsonb)) > 1000 then
    raise exception 'Stock counts must be a list of at most 1000 rows';
  end if;

  v_start := p_business_date::timestamp at time zone 'Africa/Kigali';
  v_end := (p_business_date + 1)::timestamp at time zone 'Africa/Kigali';
  select
    coalesce(sum(s.amount_paid) filter (where s.payment_method = 'CASH'),0),
    coalesce(sum(s.amount_paid) filter (where s.payment_method = 'MOBILE_MONEY'),0)
    into v_expected_cash, v_expected_mobile
    from public.sales s
   where s.status = 'COMPLETED' and s.created_at >= v_start and s.created_at < v_end;

  for v_entry in select value from jsonb_array_elements(coalesce(p_refunds,'[]'::jsonb)) loop
    v_method := upper(coalesce(v_entry->>'payment_method',''));
    v_amount := nullif(v_entry->>'amount','')::numeric;
    v_reason := trim(coalesce(v_entry->>'reason',''));
    v_refund_reference := nullif(trim(coalesce(v_entry->>'reference','')),'');
    if v_method not in ('CASH','MOBILE_MONEY') or v_amount is null or v_amount <= 0 or v_amount > 1000000000
      or length(v_reason) < 10 or length(v_reason) > 1000 or length(coalesce(v_refund_reference,'')) > 120 then
      raise exception 'Each refund requires cash/mobile method, positive amount, and a reason of at least 10 characters';
    end if;
    if v_method = 'CASH' then v_refund_cash := v_refund_cash + v_amount;
    else v_refund_mobile := v_refund_mobile + v_amount; end if;
  end loop;

  select r.id, r.status,
    to_jsonb(r) || jsonb_build_object(
      'refunds', coalesce((select jsonb_agg(to_jsonb(f) order by f.recorded_at, f.id) from public.daily_reconciliation_refunds f where f.review_id=r.id),'[]'::jsonb),
      'stock_counts', coalesce((select jsonb_agg(to_jsonb(c) order by c.product_name,c.id) from public.daily_reconciliation_stock_counts c where c.review_id=r.id),'[]'::jsonb)
    )
    into v_id, v_status, v_before
    from public.daily_reconciliation_reviews r where r.business_date = p_business_date for update;
  if v_id is null then
    insert into public.daily_reconciliation_reviews(business_date, reviewed_by)
    values(p_business_date, auth.uid()) returning id, status into v_id, v_status;
    v_action := 'DRAFT_CREATED';
  else
    if v_status = 'SIGNED_OFF' then raise exception 'This daily review is signed off and locked'; end if;
    v_action := case when coalesce(p_sign_off,false) then 'SIGNED_OFF' else 'DRAFT_UPDATED' end;
  end if;

  if p_cash_counted is not null and abs(p_cash_counted - (v_expected_cash - v_refund_cash)) > 0.01
    and length(trim(coalesce(p_cash_variance_explanation,''))) < 10 then
    raise exception 'Explain the cash variance in at least 10 characters';
  end if;
  if p_mobile_money_counted is not null and abs(p_mobile_money_counted - (v_expected_mobile - v_refund_mobile)) > 0.01
    and length(trim(coalesce(p_mobile_money_variance_explanation,''))) < 10 then
    raise exception 'Explain the mobile-money variance in at least 10 characters';
  end if;
  if coalesce(p_sign_off,false) and (p_cash_counted is null or p_mobile_money_counted is null) then
    raise exception 'Enter both the cash count and mobile-money statement total before sign-off';
  end if;
  v_count_total := jsonb_array_length(coalesce(p_stock_counts,'[]'::jsonb));
  if coalesce(p_sign_off,false) and v_count_total = 0 then
    raise exception 'Count at least one product before sign-off';
  end if;

  update public.daily_reconciliation_reviews
     set status = case when coalesce(p_sign_off,false) then 'SIGNED_OFF' else 'DRAFT' end,
         cash_counted = p_cash_counted,
         mobile_money_counted = p_mobile_money_counted,
         cash_variance_explanation = nullif(trim(coalesce(p_cash_variance_explanation,'')),''),
         mobile_money_variance_explanation = nullif(trim(coalesce(p_mobile_money_variance_explanation,'')),''),
         notes = nullif(trim(coalesce(p_notes,'')),''),
         reviewed_by = auth.uid(), reviewed_at = clock_timestamp(),
         signed_off_at = case when coalesce(p_sign_off,false) then clock_timestamp() else null end,
         updated_at = clock_timestamp()
   where id = v_id;

  delete from public.daily_reconciliation_refunds where review_id = v_id;
  for v_entry in select value from jsonb_array_elements(coalesce(p_refunds,'[]'::jsonb)) loop
    insert into public.daily_reconciliation_refunds(review_id,payment_method,amount,reference,reason,recorded_by)
    values(v_id,upper(v_entry->>'payment_method'),(v_entry->>'amount')::numeric,
      nullif(trim(coalesce(v_entry->>'reference','')),''),trim(v_entry->>'reason'),auth.uid());
  end loop;

  delete from public.daily_reconciliation_stock_counts where review_id = v_id;
  for v_entry in select value from jsonb_array_elements(coalesce(p_stock_counts,'[]'::jsonb)) loop
    begin
      v_product_id := (v_entry->>'product_id')::uuid;
      v_counted := (v_entry->>'counted_quantity')::integer;
    exception when others then
      raise exception 'Each stock count requires a valid product and whole-number quantity';
    end;
    v_count_reason := trim(coalesce(v_entry->>'explanation',''));
    if v_counted < 0 then raise exception 'Physical counts cannot be negative'; end if;
    select p.name,p.sku into v_product_name,v_sku from public.products p where p.id=v_product_id;
    if not found then raise exception 'A counted product no longer exists'; end if;
    select coalesce(sum(b.quantity_remaining),0)::integer into v_current
      from public.inventory_batches b where b.product_id=v_product_id;
    select coalesce(sum(m.quantity_delta),0)::integer into v_future
      from public.stock_movements m where m.product_id=v_product_id and m.created_at >= v_end;
    v_expected := v_current - v_future;
    v_variance := v_counted - v_expected;
    if v_variance <> 0 and length(v_count_reason) < 10 then
      raise exception 'Explain the stock-count variance for % in at least 10 characters',v_product_name;
    end if;
    insert into public.daily_reconciliation_stock_counts(
      review_id,product_id,product_name,sku,expected_quantity,counted_quantity,variance,explanation,counted_by
    ) values (v_id,v_product_id,v_product_name,v_sku,v_expected,v_counted,v_variance,
      nullif(v_count_reason,''),auth.uid());
  end loop;

  select to_jsonb(r) || jsonb_build_object(
      'refunds', coalesce((select jsonb_agg(to_jsonb(f) order by f.recorded_at, f.id) from public.daily_reconciliation_refunds f where f.review_id=r.id),'[]'::jsonb),
      'stock_counts', coalesce((select jsonb_agg(to_jsonb(c) order by c.product_name,c.id) from public.daily_reconciliation_stock_counts c where c.review_id=r.id),'[]'::jsonb)
    ) into v_after
    from public.daily_reconciliation_reviews r where r.id=v_id;
  if v_before is null and coalesce(p_sign_off,false) then v_action := 'SIGNED_OFF';
  elsif v_before is null then v_action := 'DRAFT_CREATED';
  elsif coalesce(p_sign_off,false) then v_action := 'SIGNED_OFF';
  else v_action := 'DRAFT_UPDATED'; end if;
  insert into public.daily_reconciliation_audit(review_id,business_date,actor_id,action,before_state,after_state)
  values(v_id,p_business_date,auth.uid(),v_action,v_before,v_after);
  return v_id;
end;
$$;
revoke all on function public.save_daily_reconciliation(date,numeric,numeric,text,text,jsonb,jsonb,text,boolean) from public, anon;
grant execute on function public.save_daily_reconciliation(date,numeric,numeric,text,text,jsonb,jsonb,text,boolean) to authenticated;

-- Distinguish normal employee submissions from supervisor recovery notifications.
create or replace function public.pgms_notify_shift_report_submitted()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_invoice_count bigint;
  v_invoiced_total numeric;
  v_employee_name text;
  v_message text;
  v_title text;
begin
  select count(*), coalesce(sum(s.total), 0)
    into v_invoice_count, v_invoiced_total
    from public.sales s where s.shift_id = new.id and s.status = 'COMPLETED';
  v_employee_name := coalesce(nullif(trim(new.employee_name), ''), 'Employee');
  if new.closure_kind = 'SUPERVISOR_RECOVERY' then
    v_title := 'Stale employee shift closed by supervisor';
    v_message := 'Supervisor closed the open shift for ' || v_employee_name || ' at '
      || to_char(new.ended_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC. '
      || 'This is the recorded recovery time; the employee departure time is unverified. '
      || v_invoice_count::text || ' completed sale(s) · invoiced RWF '
      || to_char(v_invoiced_total, 'FM999,999,999,990.00') || '.';
  else
    v_title := 'Shift report submitted';
    v_message := v_employee_name || ' signed out at '
      || to_char(new.ended_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC. '
      || v_invoice_count::text || ' completed sale'
      || case when v_invoice_count = 1 then '' else 's' end
      || ' · invoiced RWF ' || to_char(v_invoiced_total, 'FM999,999,999,990.00') || '.';
  end if;
  perform public.notify_pgms_bosses(v_title,v_message,'SHIFT_REPORT','STAFF_SHIFT',new.id);
  return new;
end;
$$;
revoke all on function public.pgms_notify_shift_report_submitted() from public, anon, authenticated;
drop trigger if exists pgms_shift_report_submitted on public.staff_shifts;
create trigger pgms_shift_report_submitted
after update of ended_at on public.staff_shifts
for each row when (old.ended_at is null and new.ended_at is not null)
execute function public.pgms_notify_shift_report_submitted();

-- Employee stock sales keep the existing RPC and FIFO behavior while snapshotting
-- the catalog selling price beside the actual unit price for new transactions.
create or replace function public.create_pos_sale_v2(
  p_customer_id uuid,
  p_items jsonb,
  p_payment_method text,
  p_amount_paid numeric,
  p_discount numeric default 0,
  p_notes text default null,
  p_service_performed boolean default false,
  p_service_fee numeric default 0,
  p_mechanic_name text default null,
  p_motorcycle_plate text default null,
  p_service_description text default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_sale_id uuid := gen_random_uuid();
  v_invoice text;
  v_subtotal numeric(14,2) := 0;
  v_total numeric(14,2);
  v_item jsonb;
  v_item_type text;
  v_product public.products%rowtype;
  v_qty integer;
  v_price numeric(14,2);
  v_cost numeric(14,2);
  v_manual_cost numeric(14,2);
  v_description text;
  v_alloc record;
begin
  if not public.is_pgms_staff() then raise exception 'Not authorized'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) < 1 or jsonb_array_length(p_items) > 100 then
    raise exception 'Add between 1 and 100 sale items';
  end if;
  if p_payment_method is null or p_payment_method not in ('CASH','MOBILE_MONEY','BANK_TRANSFER','CARD','CREDIT') then raise exception 'Invalid payment method'; end if;
  if p_discount is null or p_discount < 0 or p_discount > 100000000 then raise exception 'Discount is invalid'; end if;
  if p_amount_paid is null or p_amount_paid < 0 or p_amount_paid > 100000000 then raise exception 'Amount paid is invalid'; end if;
  if p_customer_id is not null and not exists(select 1 from public.customers where id=p_customer_id) then raise exception 'Customer not found'; end if;
  if coalesce(p_service_performed,false) then
    if coalesce(p_service_fee,0) < 0 or p_service_fee > 100000000 then raise exception 'Service fee is invalid'; end if;
    if nullif(trim(coalesce(p_mechanic_name,'')),'') is null or length(trim(p_mechanic_name)) > 120 then raise exception 'Enter the mechanic name for this service'; end if;
    if nullif(trim(coalesce(p_motorcycle_plate,'')),'') is null or length(trim(p_motorcycle_plate)) > 32 then raise exception 'Enter the motorcycle plate for this service'; end if;
    if length(trim(coalesce(p_service_description,''))) > 240 then raise exception 'Service description is too long'; end if;
  elsif coalesce(p_service_fee,0) <> 0 or nullif(trim(coalesce(p_mechanic_name,'')),'') is not null
      or nullif(trim(coalesce(p_motorcycle_plate,'')),'') is not null
      or nullif(trim(coalesce(p_service_description,'')),'') is not null then
    raise exception 'Service details require service to be selected';
  end if;

  for v_item in select value from jsonb_array_elements(p_items) loop
    v_item_type := coalesce(v_item->>'item_type','');
    v_qty := coalesce(nullif(v_item->>'quantity','')::integer,0);
    if v_qty < 1 or v_qty > 1000 then raise exception 'Each quantity must be a positive whole number'; end if;
    if v_item_type = 'INVENTORY' then
      select * into v_product from public.products where id=(v_item->>'product_id')::uuid and active=true for update;
      if not found then raise exception 'A selected product is unavailable'; end if;
      if v_product.selling_price <= 0 then raise exception 'Set a selling price for % before selling',v_product.name; end if;
      v_price := coalesce(nullif(v_item->>'unit_price','')::numeric,v_product.selling_price);
      if v_price <= 0 or v_price > 100000000 then raise exception 'Sale price is invalid'; end if;
      if v_price < v_product.selling_price then raise exception 'Sale price cannot be below the listed price'; end if;
      v_subtotal := v_subtotal + (v_price*v_qty);
    elsif v_item_type = 'USED' then
      v_description := trim(coalesce(v_item->>'product_name',''));
      if length(v_description) < 2 or length(v_description) > 200 then raise exception 'Enter a used part description (2 to 200 characters)'; end if;
      v_price := coalesce(nullif(v_item->>'unit_price','')::numeric,0);
      if v_price <= 0 or v_price > 100000000 then raise exception 'Used part price is invalid'; end if;
      v_manual_cost := nullif(v_item->>'unit_cost','')::numeric;
      if v_manual_cost is not null and (v_manual_cost < 0 or v_manual_cost > 100000000) then raise exception 'Used part cost is invalid'; end if;
      v_subtotal := v_subtotal + (v_price*v_qty);
    else raise exception 'Choose a stock item or a used/non-stock item'; end if;
  end loop;

  v_subtotal := v_subtotal + case when coalesce(p_service_performed,false) then coalesce(p_service_fee,0) else 0 end;
  v_total := v_subtotal-p_discount;
  if v_total < 0 then raise exception 'Discount cannot exceed the invoice subtotal'; end if;
  if p_amount_paid > v_total then raise exception 'Amount paid cannot exceed invoice total'; end if;
  if p_payment_method <> 'CREDIT' and p_amount_paid <> v_total then raise exception 'For non-credit payments, amount paid must equal the total'; end if;

  v_invoice := 'PG-' || to_char(clock_timestamp(),'YYMMDD-HH24MISS') || '-' || upper(substr(replace(v_sale_id::text,'-',''),1,6));
  insert into public.sales(id,invoice_number,customer_id,payment_method,subtotal,discount,total,amount_paid,balance_due,notes,sold_by,
    service_performed,service_fee,mechanic_name,motorcycle_plate,service_description)
  values(v_sale_id,v_invoice,p_customer_id,p_payment_method,v_subtotal,p_discount,v_total,p_amount_paid,
    greatest(v_total-p_amount_paid,0),nullif(trim(p_notes),''),auth.uid(),coalesce(p_service_performed,false),
    case when coalesce(p_service_performed,false) then coalesce(p_service_fee,0) else 0 end,
    case when coalesce(p_service_performed,false) then nullif(trim(p_mechanic_name),'') else null end,
    case when coalesce(p_service_performed,false) then nullif(trim(p_motorcycle_plate),'') else null end,
    case when coalesce(p_service_performed,false) then nullif(trim(p_service_description),'') else null end);

  for v_item in select value from jsonb_array_elements(p_items) loop
    v_item_type := v_item->>'item_type';
    v_qty := (v_item->>'quantity')::integer;
    if v_item_type = 'INVENTORY' then
      select * into v_product from public.products where id=(v_item->>'product_id')::uuid and active=true for update;
      v_price := coalesce(nullif(v_item->>'unit_price','')::numeric,v_product.selling_price);
      v_cost := 0;
      for v_alloc in select * from public.consume_stock_fifo(v_product.id,v_qty,'SALE','SALE',v_sale_id) loop
        v_cost := v_cost+(v_alloc.unit_cost*v_alloc.quantity_consumed);
      end loop;
      insert into public.sale_items(sale_id,product_id,product_name,sku,quantity,unit_price,catalog_unit_price,unit_cost,line_total,item_type,cost_known)
      values(v_sale_id,v_product.id,v_product.name,v_product.sku,v_qty,v_price,v_product.selling_price,v_cost/v_qty,v_price*v_qty,'INVENTORY',true);
    else
      v_description := trim(v_item->>'product_name');
      v_price := (v_item->>'unit_price')::numeric;
      v_manual_cost := nullif(v_item->>'unit_cost','')::numeric;
      insert into public.sale_items(sale_id,product_id,product_name,sku,quantity,unit_price,catalog_unit_price,unit_cost,line_total,item_type,cost_known)
      values(v_sale_id,null,v_description,'USED-NONSTOCK',v_qty,v_price,null,coalesce(v_manual_cost,0),v_price*v_qty,'USED',v_manual_cost is not null);
    end if;
  end loop;

  insert into public.audit_logs(actor_id,action,entity_type,entity_id,after_data)
  values(auth.uid(),'SALE_CREATED','sale',v_sale_id,jsonb_build_object(
    'invoice_number',v_invoice,'total',v_total,'payment_method',p_payment_method,
    'service_performed',coalesce(p_service_performed,false),'service_fee',case when coalesce(p_service_performed,false) then coalesce(p_service_fee,0) else 0 end,
    'item_count',jsonb_array_length(p_items)));
  return v_sale_id;
end;
$$;
revoke all on function public.create_pos_sale_v2(uuid,jsonb,text,numeric,numeric,text,boolean,numeric,text,text,text) from public, anon;
grant execute on function public.create_pos_sale_v2(uuid,jsonb,text,numeric,numeric,text,boolean,numeric,text,text,text) to authenticated;

comment on column public.sale_items.catalog_unit_price is 'Listed product selling price captured at checkout; NULL means historical baseline is unknown or line has no catalog item.';
comment on column public.staff_shifts.closure_kind is 'Employee sign-out or supervisor recovery; supervisor closure time is not a verified employee departure time.';
comment on table public.daily_reconciliation_refunds is 'Boss-declared closeout refund notes; these are not payment reversals and do not void invoices or return stock.';
