-- ==============================================================================
-- Migration: Tambah kolom koordinat alamat pelanggan & jarak pengiriman
-- Jalankan SQL ini di Supabase SQL Editor
-- ==============================================================================

-- 1. Tambah koordinat alamat di tabel users
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS latitude double precision,
  ADD COLUMN IF NOT EXISTS longitude double precision;

-- 2. Tambah koordinat & jarak pengiriman di tabel orders
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS delivery_lat double precision,
  ADD COLUMN IF NOT EXISTS delivery_lng double precision,
  ADD COLUMN IF NOT EXISTS delivery_distance_km numeric(8, 2);
