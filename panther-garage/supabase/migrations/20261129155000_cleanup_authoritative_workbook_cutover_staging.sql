-- The applied import is now the durable source-of-truth; discard the one-time staging copy.
drop table if exists public.authoritative_workbook_cutover_staging;
