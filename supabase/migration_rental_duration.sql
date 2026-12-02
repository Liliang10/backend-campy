-- ==============================================================================
-- Migration: Kalikan subtotal order dengan p_rental_duration_days di RPC create_order
-- Jalankan SQL ini di Supabase SQL Editor
-- ==============================================================================

create or replace function public.create_order(
  p_items jsonb,
  p_delivery_method text default 'pickup',
  p_payment_method text default 'BCA',
  p_delivery_address text default null,
  p_order_id text default null,
  p_date text default null,
  p_rental_duration_days int default 1
)
returns jsonb as $$
declare
  v_user_id uuid := auth.uid();
  v_order_id text;
  v_subtotal int := 0;
  v_delivery_fee int := 0;
  v_total int := 0;
  v_order_date text;
  v_return_deadline date;
  v_location text;
  v_item jsonb;
  v_prod_id text;
  v_qty int;
  v_prod record;
  v_created_items jsonb := '[]'::jsonb;
  v_res_order record;
  v_first_prod_name text := '';
  v_first_prod_sub text := '';
  v_first_unit_price int := 0;
begin
  if v_user_id is null then
    raise exception 'Akses ditolak: pengguna belum login.';
  end if;

  if p_delivery_method not in ('pickup', 'delivery') then
    raise exception 'Metode pengiriman tidak valid (harus pickup atau delivery).';
  end if;

  if p_items is null or jsonb_array_length(p_items) = 0 then
    raise exception 'Pesanan harus memiliki minimal 1 item.';
  end if;

  if p_rental_duration_days is null or p_rental_duration_days < 1 or p_rental_duration_days > 365 then
    raise exception 'Durasi sewa harus antara 1 sampai 365 hari.';
  end if;

  v_return_deadline := (now() at time zone 'Asia/Jakarta')::date + p_rental_duration_days;

  if p_delivery_method = 'delivery' then
    v_delivery_fee := 20000;
    v_location := coalesce(p_delivery_address, 'Jl. Campy No. 1, Jakarta Selatan');
  else
    v_delivery_fee := 0;
    v_location := 'Campy Store (Jl. Campy No. 1, Jakarta)';
  end if;

  if p_order_id is not null and p_order_id <> '' then
    v_order_id := p_order_id;
  else
    v_order_id := '#ORD-' || upper(substring(replace(gen_random_uuid()::text, '-', ''), 1, 8));
  end if;

  if p_date is not null and p_date <> '' then
    v_order_date := p_date;
  else
    v_order_date := to_char((now() at time zone 'Asia/Jakarta')::date, 'DD/MM/YYYY') || ' – ' || to_char(v_return_deadline, 'DD/MM/YYYY');
  end if;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_prod_id := v_item->>'product_id';
    v_qty := coalesce((v_item->>'qty')::int, 1);

    if v_qty <= 0 then
      raise exception 'Kuantitas produk tidak valid: %', v_qty;
    end if;

    select id, name, sub, price, stock
      into v_prod
      from public.products
     where id = v_prod_id
       for update;

    if not found then
      raise exception 'Produk dengan ID "%" tidak ditemukan.', v_prod_id;
    end if;

    if v_prod.stock < v_qty then
      raise exception 'Stok tidak mencukupi untuk % (stok tersedia: %, diminta: %).', v_prod.name, v_prod.stock, v_qty;
    end if;

    update public.products
       set stock = stock - v_qty
     where id = v_prod_id;

    if v_first_prod_name = '' then
      v_first_prod_name := v_prod.name;
      v_first_prod_sub := v_prod.sub;
      v_first_unit_price := v_prod.price;
    end if;

    v_subtotal := v_subtotal + (v_prod.price * v_qty * p_rental_duration_days);
  end loop;

  v_total := v_subtotal + v_delivery_fee;

  insert into public.orders (
    id,
    user_id,
    product_name,
    product_sub,
    qty,
    unit_price,
    subtotal,
    delivery_method,
    delivery_fee,
    total,
    date,
    status,
    location,
    payment_method,
    rental_duration_days,
    return_deadline,
    created_at
  ) values (
    v_order_id,
    v_user_id,
    v_first_prod_name,
    v_first_prod_sub,
    jsonb_array_length(p_items),
    v_first_unit_price,
    v_subtotal,
    p_delivery_method,
    v_delivery_fee,
    v_total,
    v_order_date,
    'active',
    v_location,
    p_payment_method,
    p_rental_duration_days,
    v_return_deadline,
    now()
  )
  returning * into v_res_order;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_prod_id := v_item->>'product_id';
    v_qty := coalesce((v_item->>'qty')::int, 1);

    select id, name, sub, price into v_prod from public.products where id = v_prod_id;

    insert into public.order_items (
      order_id,
      product_id,
      product_name,
      product_sub,
      qty,
      unit_price
    ) values (
      v_order_id,
      v_prod.id,
      v_prod.name,
      v_prod.sub,
      v_qty,
      v_prod.price
    );

    v_created_items := v_created_items || jsonb_build_object(
      'product_id', v_prod.id,
      'product_name', v_prod.name,
      'product_sub', v_prod.sub,
      'qty', v_qty,
      'unit_price', v_prod.price
    );
  end loop;

  return jsonb_build_object(
    'id', v_res_order.id,
    'user_id', v_res_order.user_id,
    'product_name', v_res_order.product_name,
    'subtotal', v_res_order.subtotal,
    'delivery_method', v_res_order.delivery_method,
    'delivery_fee', v_res_order.delivery_fee,
    'total', v_res_order.total,
    'date', v_res_order.date,
    'status', v_res_order.status,
    'location', v_res_order.location,
    'payment_method', v_res_order.payment_method,
    'rental_duration_days', v_res_order.rental_duration_days,
    'return_deadline', v_res_order.return_deadline,
    'created_at', v_res_order.created_at,
    'items', v_created_items
  );
end;
$$ language plpgsql security definer set search_path = public;
