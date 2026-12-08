-- 007_review_requests.sql
-- Rating card shown to a returning customer after a finished visit.
-- Run on STAGING first, in the Neon SQL Editor as neondb_owner.
-- Extends reviews_log (one row per booking). Customers can only touch the row of their own booking.
BEGIN;

DO $preflight$
BEGIN
  IF pg_catalog.to_regclass('public.reviews_log') IS NULL OR pg_catalog.to_regclass('public.bookings') IS NULL THEN
    RAISE EXCEPTION '007 needs reviews_log and bookings (run migrations 003-006 first).';
  END IF;
END
$preflight$;

ALTER TABLE reviews_log
  ADD COLUMN IF NOT EXISTS rating INTEGER,
  ADD COLUMN IF NOT EXISTS feedback_text TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS didnt_visit BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS skip_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS rated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

ALTER TABLE reviews_log DROP CONSTRAINT IF EXISTS reviews_log_rating_check;
ALTER TABLE reviews_log
  ADD CONSTRAINT reviews_log_rating_check CHECK (rating IS NULL OR rating BETWEEN 1 AND 5);
ALTER TABLE reviews_log DROP CONSTRAINT IF EXISTS reviews_log_feedback_len_check;
ALTER TABLE reviews_log
  ADD CONSTRAINT reviews_log_feedback_len_check CHECK (char_length(feedback_text) <= 600);
ALTER TABLE reviews_log DROP CONSTRAINT IF EXISTS reviews_log_skip_count_check;
ALTER TABLE reviews_log
  ADD CONSTRAINT reviews_log_skip_count_check CHECK (skip_count >= 0);

CREATE INDEX IF NOT EXISTS reviews_log_salon_rated_idx ON reviews_log (salon_id, rated_at DESC);

-- Customer (PUBLIC_FLOW) access: only the row of a booking that belongs to the signed client. No DELETE.
DROP POLICY IF EXISTS reviews_log_public_flow_select ON reviews_log;
CREATE POLICY reviews_log_public_flow_select ON reviews_log
  FOR SELECT
  USING (
    current_workcraft_role() = 'PUBLIC_FLOW'
    AND NULLIF(current_workcraft_salon_id(), '') IS NOT NULL
    AND salon_id = current_workcraft_salon_id()
    AND NULLIF(current_workcraft_client_id(), '') IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM bookings b
      WHERE b.id = reviews_log.booking_id
        AND b.salon_id = reviews_log.salon_id
        AND b.client_id = current_workcraft_client_id()
    )
  );

DROP POLICY IF EXISTS reviews_log_public_flow_insert ON reviews_log;
CREATE POLICY reviews_log_public_flow_insert ON reviews_log
  FOR INSERT
  WITH CHECK (
    current_workcraft_role() = 'PUBLIC_FLOW'
    AND NULLIF(current_workcraft_salon_id(), '') IS NOT NULL
    AND salon_id = current_workcraft_salon_id()
    AND NULLIF(current_workcraft_client_id(), '') IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM bookings b
      WHERE b.id = reviews_log.booking_id
        AND b.salon_id = reviews_log.salon_id
        AND b.client_id = current_workcraft_client_id()
    )
  );

DROP POLICY IF EXISTS reviews_log_public_flow_update ON reviews_log;
CREATE POLICY reviews_log_public_flow_update ON reviews_log
  FOR UPDATE
  USING (
    current_workcraft_role() = 'PUBLIC_FLOW'
    AND NULLIF(current_workcraft_salon_id(), '') IS NOT NULL
    AND salon_id = current_workcraft_salon_id()
    AND NULLIF(current_workcraft_client_id(), '') IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM bookings b
      WHERE b.id = reviews_log.booking_id
        AND b.salon_id = reviews_log.salon_id
        AND b.client_id = current_workcraft_client_id()
    )
  )
  WITH CHECK (
    current_workcraft_role() = 'PUBLIC_FLOW'
    AND NULLIF(current_workcraft_salon_id(), '') IS NOT NULL
    AND salon_id = current_workcraft_salon_id()
    AND NULLIF(current_workcraft_client_id(), '') IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM bookings b
      WHERE b.id = reviews_log.booking_id
        AND b.salon_id = reviews_log.salon_id
        AND b.client_id = current_workcraft_client_id()
    )
  );

-- Staging application role (same pattern as migration 004). Production needs its own explicit grant.
DO $grant$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'staging_app_role') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON TABLE public.reviews_log TO staging_app_role';
  END IF;
END
$grant$;

COMMIT;
