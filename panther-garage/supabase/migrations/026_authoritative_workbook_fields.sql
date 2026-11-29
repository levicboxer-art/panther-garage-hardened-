-- Preserve the authoritative workbook's supplier reference and POI as distinct product fields.
alter table public.products add column if not exists supplier_reference text;
alter table public.products add column if not exists poi text;
alter table public.inventory_import_items add column if not exists supplier_reference text;
alter table public.inventory_import_items add column if not exists poi text;
comment on column public.products.supplier_reference is 'Source/supplier part reference from the authoritative garage inventory.';
comment on column public.products.poi is 'Workbook POI value; kept separate from motorcycle compatibility.';

create or replace function public.stage_inventory_import(
  p_primary_file text,
  p_source_summary jsonb,
  p_items jsonb,
  p_conflicts jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_import_id uuid;
  v_reference text;
  v_conflict jsonb;
  v_item_id uuid;
begin
  if not public.is_pgms_boss() then raise exception 'Only BOSS can stage an inventory import'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'No import rows were supplied';
  end if;

  insert into public.inventory_imports(reference, status, primary_file, source_summary, created_by)
  values (
    'IMP-' || to_char(now(),'YYYYMMDD-HH24MISS') || '-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,4)),
    'REVIEW', p_primary_file, coalesce(p_source_summary,'{}'::jsonb), auth.uid()
  )
  returning id, reference into v_import_id, v_reference;

  insert into public.inventory_import_items(
    import_id, source_file, source_sheet, source_row, source_role,
    original_name, original_reference, original_model, supplier_reference, poi,
    quantity, unit_cost, suggested_sell, stock_purchase_value,
    potential_sales_value, recalculated_stock_value,
    compatibility, category, proposed_sku, decision, review_status,
    approved_selling_price, approved_category, approved_compatibility,
    notes, conflicts, has_blocking_conflict
  )
  select
    v_import_id, x.source_file, coalesce(x.source_sheet,'Spare Parts Inventory'), x.source_row, x.source_role,
    x.original_name, x.original_reference, x.original_model, x.supplier_reference, x.poi,
    x.quantity, x.unit_cost, x.suggested_sell, x.stock_purchase_value,
    x.potential_sales_value, x.recalculated_stock_value,
    coalesce(nullif(trim(x.compatibility),''),'UNCONFIRMED'),
    coalesce(nullif(trim(x.category),''),'UNCLASSIFIED'),
    x.proposed_sku,
    case when x.source_role='COMPARISON' then 'SKIP'
         when x.decision in ('PENDING','CREATE','MATCH','ADD_BATCH','SKIP') then x.decision
         else 'PENDING' end,
    case when x.source_role='COMPARISON' then 'SKIPPED'
         when x.review_status in ('NEEDS_REVIEW','APPROVED','SKIPPED') then x.review_status
         else 'NEEDS_REVIEW' end,
    x.approved_selling_price, x.approved_category, x.approved_compatibility,
    x.notes, coalesce(x.conflicts,'[]'::jsonb), coalesce(x.has_blocking_conflict,false)
  from jsonb_to_recordset(p_items) as x(
    source_file text, source_sheet text, source_row integer, source_role text,
    original_name text, original_reference text, original_model text, supplier_reference text, poi text,
    quantity integer, unit_cost numeric, suggested_sell numeric,
    stock_purchase_value numeric, potential_sales_value numeric,
    recalculated_stock_value numeric, compatibility text, category text,
    proposed_sku text, decision text, review_status text,
    approved_selling_price numeric, approved_category text,
    approved_compatibility text, notes text, conflicts jsonb,
    has_blocking_conflict boolean
  );

  for v_conflict in select value from jsonb_array_elements(coalesce(p_conflicts,'[]'::jsonb)) loop
    select id into v_item_id
    from public.inventory_import_items
    where import_id = v_import_id
      and source_file = v_conflict->>'sourceFile'
      and source_row = nullif(v_conflict->>'sourceRow','')::integer
    limit 1;

    insert into public.inventory_import_conflicts(
      import_id, item_id, conflict_type, severity, detail,
      source_file, source_row, comparison_file, comparison_row
    ) values (
      v_import_id, v_item_id,
      coalesce(v_conflict->>'conflictType','UNCLASSIFIED_CONFLICT'),
      case when v_conflict->>'severity' in ('INFO','WARNING','BLOCKING') then v_conflict->>'severity' else 'WARNING' end,
      coalesce(v_conflict->>'detail','No detail supplied.'),
      v_conflict->>'sourceFile',
      nullif(v_conflict->>'sourceRow','')::integer,
      v_conflict->>'comparisonFile',
      nullif(v_conflict->>'comparisonRow','')::integer
    );
  end loop;

  insert into public.audit_logs(actor_id,action,entity_type,entity_id,after_data)
  values(auth.uid(),'INVENTORY_IMPORT_STAGED','inventory_import',v_import_id,
    jsonb_build_object('reference',v_reference,'primary_file',p_primary_file));

  return jsonb_build_object('import_id',v_import_id,'reference',v_reference,'status','REVIEW');
end; $$;

create or replace function public.apply_inventory_import(p_import_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_import public.inventory_imports%rowtype;
  v_item public.inventory_import_items%rowtype;
  v_product_id uuid;
  v_product_found uuid;
  v_batch_id uuid;
  v_movement_id uuid;
  v_existing_batch uuid;
  v_sku text;
  v_price numeric(14,2);
  v_price_status text;
  v_category text;
  v_compatibility text;
  v_key text;
  v_created integer := 0;
  v_matched integer := 0;
  v_batches integer := 0;
  v_movements integer := 0;
  v_imported integer := 0;
  v_skipped integer := 0;
  v_units integer := 0;
  v_value numeric(14,2) := 0;
  v_errors jsonb := '[]'::jsonb;
  v_pending integer := 0;
  v_report jsonb;
begin
  if not public.is_pgms_boss() then raise exception 'Only BOSS can apply an inventory import'; end if;
  select * into v_import from public.inventory_imports where id=p_import_id for update;
  if not found then raise exception 'Import not found'; end if;
  if v_import.status = 'APPLIED' then return coalesce(v_import.report,'{}'::jsonb); end if;
  if v_import.status <> 'APPROVED' then raise exception 'Approve the import before applying it'; end if;

  for v_item in
    select * from public.inventory_import_items
    where import_id=p_import_id and source_role='PRIMARY'
    order by source_row
  loop
    begin
      if v_item.review_status <> 'APPROVED' or v_item.decision = 'SKIP' then
        v_skipped := v_skipped + 1;
        continue;
      end if;
      if v_item.quantity is null or v_item.quantity <= 0 or v_item.unit_cost is null then
        raise exception 'Row % has no usable quantity or purchase cost', v_item.source_row;
      end if;

      v_key := lower(v_item.source_file) || '#' || lower(v_item.source_sheet) || '#' || v_item.source_row::text;
      select id into v_existing_batch from public.inventory_batches where import_source_key=v_key;
      if v_existing_batch is not null then
        update public.inventory_import_items
        set applied=true, applied_batch_id=v_existing_batch,
            notes=concat_ws(E'\n',notes,'Source row was already applied by an earlier import; stock was not increased again.')
        where id=v_item.id;
        v_skipped := v_skipped + 1;
        continue;
      end if;

      v_product_id := null;
      if v_item.decision in ('MATCH','ADD_BATCH') then
        if v_item.matched_product_id is not null then
          select id into v_product_id from public.products where id=v_item.matched_product_id;
        elsif nullif(trim(v_item.proposed_sku),'') is not null then
          select id into v_product_id from public.products where sku=trim(v_item.proposed_sku);
        end if;
        if v_product_id is null then
          raise exception 'No existing product was matched for row %', v_item.source_row;
        end if;
        v_matched := v_matched + 1;
      elsif v_item.decision = 'CREATE' then
        v_sku := coalesce(nullif(trim(v_item.proposed_sku),''), 'PG-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,8)));
        select id into v_product_found from public.products where sku=v_sku;
        if v_product_found is not null then
          -- A duplicate row deliberately split into a variant needs its own SKU.
          v_sku := v_sku || '-' || v_item.source_row::text;
          select id into v_product_found from public.products where sku=v_sku;
          if v_product_found is not null then
            v_sku := 'PG-' || upper(substr(md5(v_item.source_file || '#' || v_item.source_row::text || '#' || clock_timestamp()::text),1,10));
          end if;
        end if;

        v_price := coalesce(v_item.approved_selling_price, v_item.suggested_sell, 0);
        v_price_status := case
          when v_price > 0 and (v_item.approved_selling_price is not null or v_price >= v_item.unit_cost) then 'CONFIRMED'
          else 'PRICE NEEDS REVIEW'
        end;
        v_category := coalesce(nullif(trim(v_item.approved_category),''), nullif(trim(v_item.category),''), 'UNCLASSIFIED');
        v_compatibility := coalesce(nullif(trim(v_item.approved_compatibility),''), nullif(trim(v_item.compatibility),''), 'UNCONFIRMED');

        insert into public.products(
          sku,name,category,supplier_reference,poi,brand,description,compatibility,unit,image_url,
          selling_price,minimum_stock,active,price_status,keywords,source_kind
        ) values (
          v_sku,v_item.original_name,v_category,v_item.supplier_reference,v_item.poi,null,null,v_compatibility,'piece',null,
          v_price,0,true,v_price_status,null,'IMPORT'
        ) returning id into v_product_id;
        v_created := v_created + 1;
      else
        raise exception 'Row % has no import decision', v_item.source_row;
      end if;

      -- Apply BOSS-approved catalogue values to an existing product without
      -- overwriting a price that was already confirmed.
      if v_item.approved_selling_price is not null then
        update public.products
        set selling_price=v_item.approved_selling_price, price_status='CONFIRMED'
        where id=v_product_id
          and (price_status <> 'CONFIRMED' or selling_price <= 0);
      end if;
      if nullif(trim(v_item.approved_category),'') is not null then
        update public.products
        set category=trim(v_item.approved_category)
        where id=v_product_id and (category is null or category='' or category='UNCLASSIFIED');
      end if;
      if nullif(trim(v_item.approved_compatibility),'') is not null then
        update public.products
        set compatibility=trim(v_item.approved_compatibility)
        where id=v_product_id and (compatibility is null or compatibility='' or compatibility='UNCONFIRMED');
      end if;

      if v_item.supplier_reference is not null or v_item.poi is not null then
        update public.products
        set supplier_reference=coalesce(v_item.supplier_reference,supplier_reference),
            poi=coalesce(v_item.poi,poi)
        where id=v_product_id;
      end if;

      insert into public.inventory_batches(
        product_id, quantity_received, quantity_remaining, unit_cost,
        received_at, receipt_reference, received_by, import_source_key, source_import_item_id
      ) values (
        v_product_id, v_item.quantity, v_item.quantity, v_item.unit_cost,
        now(), 'OPENING ' || v_import.reference || ' / ' || v_item.source_file || ' row ' || v_item.source_row,
        auth.uid(), v_key, v_item.id
      ) returning id into v_batch_id;
      v_batches := v_batches + 1;

      insert into public.stock_movements(
        product_id,batch_id,movement_type,quantity_delta,reason,
        reference_type,reference_id,created_by,import_source_key
      ) values (
        v_product_id,v_batch_id,'OPENING',v_item.quantity,
        'Opening stock from ' || v_item.source_file || ' row ' || v_item.source_row || ' (import ' || v_import.reference || ')',
        'INVENTORY_IMPORT_ITEM',v_item.id,auth.uid(),v_key
      ) returning id into v_movement_id;
      v_movements := v_movements + 1;

      update public.inventory_import_items
      set applied=true, matched_product_id=v_product_id,
          applied_batch_id=v_batch_id, applied_movement_id=v_movement_id
      where id=v_item.id;

      v_imported := v_imported + 1;
      v_units := v_units + v_item.quantity;
      v_value := v_value + (v_item.quantity * v_item.unit_cost);
    exception when others then
      v_errors := v_errors || jsonb_build_array(jsonb_build_object(
        'source_file', v_item.source_file,
        'source_row', v_item.source_row,
        'message', sqlerrm
      ));
      update public.inventory_import_items
      set errors = errors || jsonb_build_array(jsonb_build_object('message',sqlerrm)),
          review_status='NEEDS_REVIEW'
      where id=v_item.id;
    end;
  end loop;

  select count(*) into v_pending
  from public.inventory_import_items
  where import_id=p_import_id and source_role='PRIMARY' and review_status='NEEDS_REVIEW';

  v_report := jsonb_build_object(
    'import_reference', v_import.reference,
    'primary_file', v_import.primary_file,
    'records_read', (select count(*) from public.inventory_import_items where import_id=p_import_id),
    'primary_records', (select count(*) from public.inventory_import_items where import_id=p_import_id and source_role='PRIMARY'),
    'comparison_records', (select count(*) from public.inventory_import_items where import_id=p_import_id and source_role='COMPARISON'),
    'records_approved', (select count(*) from public.inventory_import_items where import_id=p_import_id and source_role='PRIMARY' and review_status='APPROVED'),
    'records_imported', v_imported,
    'products_created', v_created,
    'products_matched', v_matched,
    'inventory_batches_created', v_batches,
    'stock_movements_created', v_movements,
    'records_skipped', v_skipped,
    'records_requiring_review', v_pending,
    'units_imported', v_units,
    'purchase_value_imported', v_value,
    'errors', v_errors,
    'applied_at', now()
  );

  update public.inventory_imports
  set status='APPLIED', applied_at=now(), report=v_report
  where id=p_import_id;

  insert into public.audit_logs(actor_id,action,entity_type,entity_id,after_data)
  values(auth.uid(),'INVENTORY_IMPORT_APPLIED','inventory_import',p_import_id,v_report);

  return v_report;
end; $$;
