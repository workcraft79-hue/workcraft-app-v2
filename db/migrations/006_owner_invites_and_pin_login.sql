-- 006_owner_invites_and_pin_login.sql
-- Salon owner onboarding by one-time invite link + owner-chosen PIN.
-- Run on STAGING first, in the Neon SQL Editor as neondb_owner.
-- Raw links and raw PINs are never stored: only one-way fingerprints (hashes) created by the app.
-- All access goes through the SECURITY DEFINER functions below; the tables themselves stay closed.
BEGIN;

DO $preflight$
DECLARE
  v_ok BOOLEAN;
BEGIN
  IF pg_catalog.to_regclass('public.app_users') IS NULL OR pg_catalog.to_regclass('public.salons') IS NULL THEN
    RAISE EXCEPTION 'BLOCKED: app_users or salons table is missing';
  END IF;
  IF pg_catalog.to_regprocedure('public.current_workcraft_role()') IS NULL THEN
    RAISE EXCEPTION 'BLOCKED: signed actor context (migration 005) is not installed';
  END IF;
  -- The functions below write to RLS-protected tables as their owner. That only works when the
  -- migration runner (the function owner) is allowed to bypass row-level security.
  SELECT (rolsuper OR rolbypassrls) INTO v_ok FROM pg_catalog.pg_roles WHERE rolname = current_user;
  IF v_ok IS NOT TRUE THEN
    RAISE EXCEPTION 'BLOCKED: run this migration as neondb_owner (the role must bypass RLS to own these functions)';
  END IF;
END
$preflight$;

CREATE TABLE IF NOT EXISTS public.owner_invites (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  salon_id    TEXT NOT NULL REFERENCES public.salons(id) ON DELETE CASCADE,
  owner_name  TEXT NOT NULL,
  owner_phone TEXT NOT NULL CHECK (owner_phone ~ '^\+[1-9][0-9]{7,14}$'),
  token_hash  TEXT NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  created_by  TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ,
  revoked_at  TIMESTAMPTZ,
  CHECK (expires_at > created_at)
);
CREATE INDEX IF NOT EXISTS idx_owner_invites_salon ON public.owner_invites (salon_id);

CREATE TABLE IF NOT EXISTS public.owner_credentials (
  user_id         UUID PRIMARY KEY REFERENCES public.app_users(id) ON DELETE CASCADE,
  pin_hash        TEXT NOT NULL CHECK (length(pin_hash) >= 40),
  failed_attempts INTEGER NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  locked_until    TIMESTAMPTZ,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.owner_invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.owner_invites FORCE ROW LEVEL SECURITY;
ALTER TABLE public.owner_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.owner_credentials FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.owner_invites FROM PUBLIC;
REVOKE ALL ON TABLE public.owner_credentials FROM PUBLIC;

-- Founder may read invite metadata (never the PIN table). No other direct access exists.
DROP POLICY IF EXISTS owner_invites_founder_select ON public.owner_invites;
CREATE POLICY owner_invites_founder_select ON public.owner_invites
  FOR SELECT USING (public.current_workcraft_role() = 'FOUNDER');

-- 1) Founder creates an invite (the app supplies the hash of the random link token).
CREATE OR REPLACE FUNCTION public.create_owner_invite(
  p_salon_id TEXT, p_owner_name TEXT, p_owner_phone TEXT,
  p_token_hash TEXT, p_expires_at TIMESTAMPTZ, p_created_by TEXT
) RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $fn$
DECLARE v_id UUID;
BEGIN
  IF public.current_workcraft_role() IS DISTINCT FROM 'FOUNDER' THEN
    RAISE EXCEPTION 'Only FOUNDER may create owner invites' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.salons WHERE id = p_salon_id) THEN
    RAISE EXCEPTION 'Salon not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_expires_at <= pg_catalog.now() OR p_expires_at > pg_catalog.now() + INTERVAL '14 days' THEN
    RAISE EXCEPTION 'Invite expiry must be within the next 14 days' USING ERRCODE = '22023';
  END IF;
  -- A new invite replaces any earlier unused one for the same salon.
  UPDATE public.owner_invites SET revoked_at = pg_catalog.now()
   WHERE salon_id = p_salon_id AND used_at IS NULL AND revoked_at IS NULL;
  INSERT INTO public.owner_invites (salon_id, owner_name, owner_phone, token_hash, created_by, expires_at)
  VALUES (p_salon_id, pg_catalog.btrim(p_owner_name), p_owner_phone, p_token_hash, p_created_by, p_expires_at)
  RETURNING id INTO v_id;
  RETURN v_id;
END
$fn$;

-- 2) Public: what does this link belong to? Returns nothing unless the link is valid.
CREATE OR REPLACE FUNCTION public.inspect_owner_invite(p_token_hash TEXT)
RETURNS TABLE (salon_id TEXT, salon_name TEXT, public_code TEXT, owner_name TEXT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $fn$
  SELECT i.salon_id, s.salon_name, s.public_code, i.owner_name
    FROM public.owner_invites i JOIN public.salons s ON s.id = i.salon_id
   WHERE i.token_hash = p_token_hash
     AND i.used_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > pg_catalog.now();
$fn$;

-- 3) Public: redeem the link once and set the PIN (the app supplies the PIN hash).
CREATE OR REPLACE FUNCTION public.redeem_owner_invite(p_token_hash TEXT, p_pin_hash TEXT)
RETURNS TABLE (user_id UUID, salon_id TEXT, display_name TEXT, phone TEXT)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $fn$
DECLARE
  v_inv public.owner_invites%ROWTYPE;
  v_user public.app_users%ROWTYPE;
BEGIN
  IF p_pin_hash IS NULL OR pg_catalog.length(p_pin_hash) < 40 THEN
    RAISE EXCEPTION 'Invalid PIN data' USING ERRCODE = '22023';
  END IF;
  SELECT i.* INTO v_inv FROM public.owner_invites AS i WHERE i.token_hash = p_token_hash FOR UPDATE;
  IF NOT FOUND OR v_inv.used_at IS NOT NULL OR v_inv.revoked_at IS NOT NULL OR v_inv.expires_at <= pg_catalog.now() THEN
    RAISE EXCEPTION 'Invite link is invalid or expired' USING ERRCODE = 'P0002';
  END IF;

  SELECT u.* INTO v_user FROM public.app_users AS u WHERE u.phone = v_inv.owner_phone FOR UPDATE;
  IF FOUND THEN
    IF v_user.user_role IS DISTINCT FROM 'SALON_OWNER' OR v_user.salon_id IS DISTINCT FROM v_inv.salon_id THEN
      RAISE EXCEPTION 'This phone number is already used by another account' USING ERRCODE = '23505';
    END IF;
    UPDATE public.app_users AS au SET is_active = TRUE, display_name = v_inv.owner_name, updated_at = pg_catalog.now()
     WHERE au.id = v_user.id;
  ELSE
    INSERT INTO public.app_users (display_name, phone, user_role, salon_id, is_active)
    VALUES (v_inv.owner_name, v_inv.owner_phone, 'SALON_OWNER', v_inv.salon_id, TRUE)
    RETURNING * INTO v_user;
  END IF;

  INSERT INTO public.owner_credentials (user_id, pin_hash, failed_attempts, locked_until, updated_at)
  VALUES (v_user.id, p_pin_hash, 0, NULL, pg_catalog.now())
  ON CONFLICT ON CONSTRAINT owner_credentials_pkey DO UPDATE
    SET pin_hash = EXCLUDED.pin_hash, failed_attempts = 0, locked_until = NULL, updated_at = pg_catalog.now();

  UPDATE public.owner_invites AS oi SET used_at = pg_catalog.now() WHERE oi.id = v_inv.id;

  RETURN QUERY SELECT v_user.id, v_user.salon_id, v_inv.owner_name, v_inv.owner_phone;
END
$fn$;

-- 4) Public: look up an owner by phone for PIN login (the app compares the PIN hash itself).
CREATE OR REPLACE FUNCTION public.owner_login_lookup(p_phone TEXT)
RETURNS TABLE (user_id UUID, salon_id TEXT, display_name TEXT, pin_hash TEXT, locked_until TIMESTAMPTZ)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $fn$
  SELECT u.id, u.salon_id, u.display_name, c.pin_hash, c.locked_until
    FROM public.app_users u JOIN public.owner_credentials c ON c.user_id = u.id
   WHERE u.phone = p_phone AND u.user_role = 'SALON_OWNER' AND u.is_active;
$fn$;

-- 5) Public: record a login result. 5 wrong PINs lock the account for 15 minutes.
CREATE OR REPLACE FUNCTION public.owner_login_record(p_user_id UUID, p_success BOOLEAN)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $fn$
DECLARE v_locked TIMESTAMPTZ;
BEGIN
  IF p_success THEN
    UPDATE public.owner_credentials SET failed_attempts = 0, locked_until = NULL, updated_at = pg_catalog.now()
     WHERE user_id = p_user_id;
    RETURN NULL;
  END IF;
  UPDATE public.owner_credentials
     SET locked_until = CASE WHEN failed_attempts + 1 >= 5 THEN pg_catalog.now() + INTERVAL '15 minutes' ELSE locked_until END,
         failed_attempts = CASE WHEN failed_attempts + 1 >= 5 THEN 0 ELSE failed_attempts + 1 END,
         updated_at = pg_catalog.now()
   WHERE user_id = p_user_id
   RETURNING locked_until INTO v_locked;
  RETURN v_locked;
END
$fn$;

REVOKE ALL ON FUNCTION public.create_owner_invite(TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.inspect_owner_invite(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.redeem_owner_invite(TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.owner_login_lookup(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.owner_login_record(UUID, BOOLEAN) FROM PUBLIC;

DO $grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'staging_app_role') THEN
    GRANT EXECUTE ON FUNCTION public.create_owner_invite(TEXT, TEXT, TEXT, TEXT, TIMESTAMPTZ, TEXT) TO staging_app_role;
    GRANT EXECUTE ON FUNCTION public.inspect_owner_invite(TEXT) TO staging_app_role;
    GRANT EXECUTE ON FUNCTION public.redeem_owner_invite(TEXT, TEXT) TO staging_app_role;
    GRANT EXECUTE ON FUNCTION public.owner_login_lookup(TEXT) TO staging_app_role;
    GRANT EXECUTE ON FUNCTION public.owner_login_record(UUID, BOOLEAN) TO staging_app_role;
  END IF;
END
$grants$;

COMMIT;

-- RESULT TO SEND BACK (read-only):
SELECT
  (SELECT COUNT(*) FROM pg_catalog.pg_proc WHERE proname IN ('create_owner_invite','inspect_owner_invite','redeem_owner_invite','owner_login_lookup','owner_login_record')) AS functions_found,
  (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('owner_invites','owner_credentials')) AS tables_found;
