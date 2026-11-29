-- Enforce the existing product price-review status at the inventory sale boundary.
create or replace function public.pgms_require_confirmed_inventory_sale_price()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_price_status text;
begin
  if new.item_type = 'USED' or new.product_id is null then
    return new;
  end if;

  select price_status into v_price_status
  from public.products
  where id = new.product_id and active = true
  for share;

  if v_price_status is distinct from 'CONFIRMED' then
    raise exception 'Confirm the selling price for this product before recording an inventory sale';
  end if;

  return new;
end;
$$;

revoke all on function public.pgms_require_confirmed_inventory_sale_price() from public, anon, authenticated;
drop trigger if exists pgms_require_confirmed_inventory_sale_price on public.sale_items;
create trigger pgms_require_confirmed_inventory_sale_price
before insert on public.sale_items
for each row execute function public.pgms_require_confirmed_inventory_sale_price();
