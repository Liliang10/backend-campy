-- ==============================================================================
-- Migration: Tabel pengaturan lokasi toko Campy (diatur langsung dari aplikasi)
-- Jalankan SQL ini di Supabase SQL Editor
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.store_settings (
  id text PRIMARY KEY DEFAULT 'default',
  store_name text NOT NULL DEFAULT 'Campy Outdoor Store',
  store_address text NOT NULL DEFAULT 'Jl. Campy No. 1, Jakarta',
  latitude double precision NOT NULL DEFAULT -6.2088,
  longitude double precision NOT NULL DEFAULT 106.8456,
  rate_per_10km int NOT NULL DEFAULT 10000,
  updated_at timestamptz DEFAULT now()
);

-- Seed default row jika belum ada
INSERT INTO public.store_settings (id, store_name, store_address, latitude, longitude, rate_per_10km)
VALUES ('default', 'Campy Outdoor Store', 'Jl. Campy No. 1, Jakarta', -6.2088, 106.8456, 10000)
ON CONFLICT (id) DO NOTHING;

-- RLS
ALTER TABLE public.store_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "store_settings_select_all" ON public.store_settings;
CREATE POLICY "store_settings_select_all"
  ON public.store_settings FOR SELECT
  TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS "store_settings_write_admin" ON public.store_settings;
CREATE POLICY "store_settings_write_admin"
  ON public.store_settings FOR ALL
  TO authenticated
  USING (public.current_user_role() IN ('admin', 'super_admin', 'superadmin'))
  WITH CHECK (public.current_user_role() IN ('admin', 'super_admin', 'superadmin'));
