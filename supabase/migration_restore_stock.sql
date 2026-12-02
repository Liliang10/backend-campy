-- ==============================================================================
-- Migration: Kembalikan stok produk otomatis saat pengembalian disetujui
-- Jalankan SQL ini di Supabase SQL Editor
-- ==============================================================================

create or replace function public.review_order_return(
  p_order_id text,
  p_decision text
)
returns jsonb as $$
declare
  v_order public.orders;
  v_item record;
  v_restored_from_items bool := false;
begin
  if public.current_user_role() not in ('admin', 'super_admin', 'superadmin', 'petugas') then
    raise exception 'Hanya petugas yang dapat mengonfirmasi pengembalian.';
  end if;
  if p_decision not in ('approved', 'rejected') then
    raise exception 'Keputusan harus approved atau rejected.';
  end if;

  select * into v_order
    from public.orders
   where id = p_order_id
   for update;

  if not found then
    raise exception 'Pesanan tidak ditemukan.';
  end if;
  if v_order.return_status <> 'pending_review' or v_order.return_photo_url is null then
    raise exception 'Pesanan tidak memiliki pengajuan pengembalian yang menunggu konfirmasi.';
  end if;

  update public.orders
     set return_status = p_decision,
         status = case when p_decision = 'approved' then 'completed' else 'active' end
   where id = p_order_id
   returning * into v_order;

  -- Kembalikan stok produk saat pengembalian disetujui
  if p_decision = 'approved' then
    for v_item in
      select product_id, qty
        from public.order_items
       where order_id = p_order_id
    loop
      update public.products
         set stock = stock + coalesce(v_item.qty, 1)
       where id = v_item.product_id;
      v_restored_from_items := true;
    end loop;

    if not v_restored_from_items and v_order.product_name is not null then
      update public.products
         set stock = stock + greatest(coalesce(v_order.qty, 1), 1)
       where name = v_order.product_name;
    end if;
  end if;

  return to_jsonb(v_order);
end;
$$ language plpgsql security definer set search_path = public, auth;
