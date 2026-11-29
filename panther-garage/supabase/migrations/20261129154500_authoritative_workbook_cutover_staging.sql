-- Temporary, access-restricted staging for the one-time authoritative workbook cutover.
create table public.authoritative_workbook_cutover_staging (
  source_row integer primary key,
  stock_id text not null unique,
  category text,
  supplier_reference text,
  part_name text not null,
  poi text,
  quantity integer not null check (quantity > 0),
  unit_cost numeric(14,2) not null check (unit_cost >= 0),
  suggested_sell numeric(14,2) not null check (suggested_sell >= 0)
);
alter table public.authoritative_workbook_cutover_staging enable row level security;
revoke all on public.authoritative_workbook_cutover_staging from public, anon, authenticated;
