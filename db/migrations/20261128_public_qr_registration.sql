-- Track the latest public QR profile save for each salon customer.
-- Additive migration: existing customer and booking records are preserved.
ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS public_qr_registered_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_clients_salon_public_qr_registered_at
  ON public.clients (salon_id, public_qr_registered_at DESC)
  WHERE public_qr_registered_at IS NOT NULL;


-- Preserve the existing SECURITY DEFINER and tenant checks while stamping each
-- public QR profile save inside the protected upsert (PUBLIC_FLOW has SELECT-only RLS).
CREATE OR REPLACE FUNCTION public.upsert_public_booking_client(p_salon_id text, p_generated_id text, p_name text, p_phone_e164 text, p_preferred_lang text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_client_id TEXT;
  v_clean_lang TEXT;
  v_caller_role TEXT;
  v_prev_role TEXT;
  v_prev_salon_id TEXT;
  v_owner_bypasses_rls BOOLEAN := FALSE;
BEGIN
  v_caller_role := public.current_workcraft_role();
  IF v_caller_role NOT IN ('FOUNDER', 'SALON_OWNER', 'PUBLIC_FLOW') THEN
    RAISE EXCEPTION 'Unauthorized role for booking client upsert';
  END IF;

  IF v_caller_role <> 'FOUNDER' THEN
    IF NULLIF(public.current_workcraft_salon_id(), '') IS NULL OR p_salon_id IS DISTINCT FROM public.current_workcraft_salon_id() THEN
      RAISE EXCEPTION 'Tenant mismatch for booking client upsert';
    END IF;
  END IF;

  IF NULLIF(pg_catalog.btrim(p_salon_id), '') IS NULL
     OR NULLIF(pg_catalog.btrim(p_generated_id), '') IS NULL
     OR NULLIF(pg_catalog.btrim(p_name), '') IS NULL
     OR NULLIF(pg_catalog.btrim(p_phone_e164), '') IS NULL THEN
    RAISE EXCEPTION 'Missing required client fields for booking';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.salons s
    WHERE s.id = p_salon_id
      AND s.billing_status <> 'SUSPENDED'
  ) THEN
    RAISE EXCEPTION 'Salon is unavailable or suspended';
  END IF;

  v_clean_lang := CASE
    WHEN p_preferred_lang IN ('en', 'roman_ur', 'ur', 'ar', 'it', 'ru', 'fr', 'de', 'es')
      THEN p_preferred_lang
    ELSE 'en'
  END;

  SELECT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_roles r
    WHERE r.rolname = CURRENT_USER
      AND (r.rolsuper OR r.rolbypassrls)
  ) INTO v_owner_bypasses_rls;

  v_prev_role := COALESCE(pg_catalog.current_setting('app.current_user_role', TRUE), '');
  v_prev_salon_id := COALESCE(pg_catalog.current_setting('app.current_salon_id', TRUE), '');

  BEGIN
    IF NOT v_owner_bypasses_rls AND v_caller_role = 'PUBLIC_FLOW' THEN
      PERFORM pg_catalog.set_config('app.current_user_role', 'SALON_OWNER', true);
      PERFORM pg_catalog.set_config('app.current_salon_id', p_salon_id, true);
    END IF;

    INSERT INTO public.clients (
      id, salon_id, name, phone, phone_e164, preferred_language, preferred_lang,
      awaiting_language_selection, public_qr_registered_at
    )
    VALUES (
      p_generated_id,
      p_salon_id,
      pg_catalog.btrim(p_name),
      pg_catalog.btrim(p_phone_e164),
      pg_catalog.btrim(p_phone_e164),
      v_clean_lang,
      v_clean_lang,
      FALSE,
      pg_catalog.now()
    )
    ON CONFLICT (salon_id, phone_e164) DO UPDATE SET
      name = EXCLUDED.name,
      preferred_language = EXCLUDED.preferred_language,
      preferred_lang = EXCLUDED.preferred_lang,
      public_qr_registered_at = pg_catalog.now(),
      updated_at = pg_catalog.now()
    RETURNING id INTO v_client_id;

    IF NOT v_owner_bypasses_rls AND v_caller_role = 'PUBLIC_FLOW' THEN
      PERFORM pg_catalog.set_config('app.current_user_role', v_prev_role, true);
      PERFORM pg_catalog.set_config('app.current_salon_id', v_prev_salon_id, true);
    END IF;
  EXCEPTION
    WHEN OTHERS THEN
      IF NOT v_owner_bypasses_rls AND v_caller_role = 'PUBLIC_FLOW' THEN
        PERFORM pg_catalog.set_config('app.current_user_role', v_prev_role, true);
        PERFORM pg_catalog.set_config('app.current_salon_id', v_prev_salon_id, true);
      END IF;
      RAISE;
  END;

  PERFORM pg_catalog.set_config('app.current_client_id', v_client_id, true);
  RETURN v_client_id;
END;
$function$;
