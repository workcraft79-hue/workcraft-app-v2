-- Track the latest public QR profile save for each salon customer.
-- Additive migration: existing customer and booking records are preserved.
ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS public_qr_registered_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_clients_salon_public_qr_registered_at
  ON public.clients (salon_id, public_qr_registered_at DESC)
  WHERE public_qr_registered_at IS NOT NULL;
