-- ============================================================
-- Migration: Tambah kolom Midtrans ke tabel orders & transactions
-- Jalankan SQL ini di Supabase SQL Editor
-- ============================================================

-- 1. Tambah kolom midtrans_order_id ke tabel orders
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS midtrans_order_id TEXT;

-- Index untuk lookup cepat via midtrans_order_id
CREATE INDEX IF NOT EXISTS idx_orders_midtrans_order_id
  ON orders (midtrans_order_id);

-- 2. Tambah kolom Midtrans ke tabel transactions
ALTER TABLE transactions
  ADD COLUMN IF NOT EXISTS midtrans_transaction_id TEXT,
  ADD COLUMN IF NOT EXISTS midtrans_order_id TEXT,
  ADD COLUMN IF NOT EXISTS snap_token TEXT,
  ADD COLUMN IF NOT EXISTS failure_reason TEXT;

-- Index untuk lookup webhook
CREATE INDEX IF NOT EXISTS idx_transactions_midtrans_transaction_id
  ON transactions (midtrans_transaction_id);

CREATE INDEX IF NOT EXISTS idx_transactions_midtrans_order_id
  ON transactions (midtrans_order_id);

-- 3. Perluas nilai status yang diterima di kolom transactions.status
-- (dari hanya 'success'/'failed' jadi bisa 'pending', 'challenge', dll)
-- Jika ada constraint CHECK, hapus dulu lalu tambah yang baru
DO $$
BEGIN
  -- Coba hapus constraint lama jika ada
  ALTER TABLE transactions DROP CONSTRAINT IF EXISTS transactions_status_check;
EXCEPTION WHEN OTHERS THEN
  NULL;
END;
$$;

-- Tambah constraint baru yang mendukung semua status Midtrans
ALTER TABLE transactions
  ADD CONSTRAINT transactions_status_check
  CHECK (status IN ('pending', 'success', 'paid', 'failed', 'challenge', 'cancel', 'deny', 'expire'));
