-- P0-1 Agent invitation enrollment remediation draft.
-- NOT APPLIED. Before review/application, set the session GUC
-- workcraft.p0_1_verified_runtime_role to the independently verified Vercel Preview
-- login role. This draft intentionally does not guess or grant a role by name.

BEGIN;

DO $preflight$
DECLARE
  v_runtime_role TEXT := NULLIF(current_setting('workcraft.p0_1_verified_runtime_role', true), '');
  v_runtime RECORD;
  v_owner RECORD;
  v_constraint TEXT;
  v_table TEXT;
BEGIN
  IF v_runtime_role IS NULL THEN
    RAISE EXCEPTION
      'BLOCKED: set workcraft.p0_1_verified_runtime_role to the verified Preview login role before applying this migration';
  END IF;

  SELECT r.rolname, r.rolcanlogin, r.rolsuper, r.rolbypassrls, r.rolinherit
    INTO v_runtime
    FROM pg_catalog.pg_roles AS r
   WHERE r.rolname = v_runtime_role;
  IF NOT FOUND OR NOT v_runtime.rolcanlogin OR v_runtime.rolsuper OR v_runtime.rolbypassrls THEN
    RAISE EXCEPTION 'BLOCKED: configured Preview role is missing, non-login, superuser, or BYPASSRLS';
  END IF;
  IF v_runtime_role = 'workcraft_agent_invite_fn_owner' THEN
    RAISE EXCEPTION 'BLOCKED: application runtime role must not own the invitation functions';
  END IF;

  SELECT r.rolname, r.rolcanlogin, r.rolsuper, r.rolbypassrls
    INTO v_owner
    FROM pg_catalog.pg_roles AS r
   WHERE r.rolname = 'workcraft_agent_invite_fn_owner';
  IF FOUND AND (v_owner.rolcanlogin OR v_owner.rolsuper OR v_owner.rolbypassrls OR v_owner.rolinherit) THEN
    RAISE EXCEPTION 'BLOCKED: existing invitation function-owner role is not restricted';
  END IF;
  IF FOUND AND pg_catalog.pg_has_role(v_runtime_role, 'workcraft_agent_invite_fn_owner', 'MEMBER') THEN
    RAISE EXCEPTION 'BLOCKED: application runtime role is a member of the invitation function-owner role';
  END IF;
  IF FOUND AND EXISTS (
    SELECT 1
      FROM pg_catalog.pg_auth_members AS m
      JOIN pg_catalog.pg_roles AS r ON r.oid = m.roleid
     WHERE m.member = 'workcraft_agent_invite_fn_owner'::regrole
  ) THEN
    RAISE EXCEPTION 'BLOCKED: invitation function-owner role inherits membership in another role';
  END IF;

  FOREACH v_table IN ARRAY ARRAY['agent_invite_tokens', 'app_users', 'agent_profiles']
  LOOP
    IF NOT EXISTS (
      SELECT 1
        FROM pg_catalog.pg_class AS c
        JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public'
         AND c.relname = v_table
         AND c.relrowsecurity
         AND c.relforcerowsecurity
    ) THEN
      RAISE EXCEPTION 'BLOCKED: public.% must exist with RLS and FORCE RLS enabled', v_table;
    END IF;
  END LOOP;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute
     WHERE attrelid = 'public.agent_invite_tokens'::regclass
       AND attname IN ('token_hash', 'agent_id', 'agent_name', 'agent_phone', 'territory',
                       'country_name', 'expires_at', 'used_at', 'revoked_at', 'created_by')
       AND attnum > 0 AND NOT attisdropped
     GROUP BY attrelid
    HAVING pg_catalog.count(*) = 10
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute
     WHERE attrelid = 'public.app_users'::regclass
       AND attname IN ('id', 'email', 'phone', 'display_name', 'user_role', 'salon_id',
                       'agent_id', 'is_active', 'session_version', 'updated_at')
       AND attnum > 0 AND NOT attisdropped
     GROUP BY attrelid
    HAVING pg_catalog.count(*) = 10
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute
     WHERE attrelid = 'public.agent_profiles'::regclass
       AND attname IN ('agent_id', 'user_id', 'display_name', 'phone', 'territory',
                       'country_name', 'status', 'commission_setup_pct',
                       'commission_recurring_pct', 'created_by', 'updated_at')
       AND attnum > 0 AND NOT attisdropped
     GROUP BY attrelid
    HAVING pg_catalog.count(*) = 11
  ) THEN
    RAISE EXCEPTION 'BLOCKED: live P0-1 table columns do not match the reviewed function contract';
  END IF;

  SELECT pg_catalog.pg_get_constraintdef(c.oid)
    INTO v_constraint
    FROM pg_catalog.pg_constraint AS c
   WHERE c.conrelid = 'public.agent_profiles'::regclass
     AND c.conname = 'agent_profiles_status_check'
     AND c.contype = 'c';
  IF v_constraint IS NULL THEN
    RAISE EXCEPTION 'BLOCKED: expected live constraint agent_profiles_status_check was not found';
  END IF;
  IF pg_catalog.strpos(v_constraint, 'ACTIVE') = 0
     OR pg_catalog.strpos(v_constraint, 'SUSPENDED') = 0
     OR pg_catalog.strpos(v_constraint, 'DEACTIVATED') = 0 THEN
    RAISE EXCEPTION 'BLOCKED: live Agent status constraint differs from verified catalog evidence';
  END IF;
  IF NOT EXISTS (
    SELECT 1
      FROM pg_catalog.pg_type AS t
      JOIN pg_catalog.pg_namespace AS n ON n.oid = t.typnamespace
      JOIN pg_catalog.pg_enum AS e ON e.enumtypid = t.oid
     WHERE n.nspname = 'public'
       AND t.typname = 'workcraft_role'
       AND e.enumlabel = 'AGENT'
  ) THEN
    RAISE EXCEPTION 'BLOCKED: public.workcraft_role must contain AGENT';
  END IF;
END
$preflight$;

DO $owner_role$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles
     WHERE rolname = 'workcraft_agent_invite_fn_owner'
  ) THEN
    EXECUTE 'CREATE ROLE workcraft_agent_invite_fn_owner NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT';
  END IF;
END
$owner_role$;

-- Only add PENDING_APPROVAL to the verified existing constraint; do not recreate
-- session_version, revoked_at, created_by, or the TEXT salon relationship.
DO $status_constraint$
DECLARE
  v_definition TEXT;
BEGIN
  SELECT pg_catalog.pg_get_constraintdef(c.oid)
    INTO v_definition
    FROM pg_catalog.pg_constraint AS c
   WHERE c.conrelid = 'public.agent_profiles'::regclass
     AND c.conname = 'agent_profiles_status_check'
     AND c.contype = 'c';
  IF pg_catalog.position('PENDING_APPROVAL' IN COALESCE(v_definition, '')) = 0 THEN
    ALTER TABLE public.agent_profiles
      DROP CONSTRAINT agent_profiles_status_check;
    ALTER TABLE public.agent_profiles
      ADD CONSTRAINT agent_profiles_status_check
      CHECK (status IN ('PENDING_APPROVAL', 'ACTIVE', 'SUSPENDED', 'DEACTIVATED'));
  END IF;
END
$status_constraint$;

ALTER TABLE public.agent_invite_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_invite_tokens FORCE ROW LEVEL SECURITY;
ALTER TABLE public.app_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_users FORCE ROW LEVEL SECURITY;
ALTER TABLE public.agent_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agent_profiles FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS agent_invite_fn_select ON public.agent_invite_tokens;
CREATE POLICY agent_invite_fn_select ON public.agent_invite_tokens
  FOR SELECT TO workcraft_agent_invite_fn_owner USING (TRUE);
DROP POLICY IF EXISTS agent_invite_fn_update_used ON public.agent_invite_tokens;
CREATE POLICY agent_invite_fn_update_used ON public.agent_invite_tokens
  FOR UPDATE TO workcraft_agent_invite_fn_owner USING (TRUE) WITH CHECK (TRUE);
DROP POLICY IF EXISTS app_users_agent_invite_fn_insert ON public.app_users;
CREATE POLICY app_users_agent_invite_fn_insert ON public.app_users
  FOR INSERT TO workcraft_agent_invite_fn_owner WITH CHECK (TRUE);
DROP POLICY IF EXISTS agent_profiles_agent_invite_fn_insert ON public.agent_profiles;
CREATE POLICY agent_profiles_agent_invite_fn_insert ON public.agent_profiles
  FOR INSERT TO workcraft_agent_invite_fn_owner WITH CHECK (TRUE);

GRANT USAGE ON SCHEMA public TO workcraft_agent_invite_fn_owner;
GRANT SELECT ON public.agent_invite_tokens TO workcraft_agent_invite_fn_owner;
GRANT UPDATE (used_at) ON public.agent_invite_tokens TO workcraft_agent_invite_fn_owner;
GRANT INSERT (id, email, phone, display_name, user_role, salon_id, agent_id, is_active)
  ON public.app_users TO workcraft_agent_invite_fn_owner;
GRANT INSERT (
  agent_id, user_id, display_name, phone, territory, country_name, status,
  commission_setup_pct, commission_recurring_pct, created_by
) ON public.agent_profiles TO workcraft_agent_invite_fn_owner;
GRANT CREATE ON SCHEMA public TO workcraft_agent_invite_fn_owner;

CREATE OR REPLACE FUNCTION public.inspect_agent_invitation(p_token_hash TEXT)
RETURNS TABLE (
  outcome TEXT,
  agent_id TEXT,
  agent_name TEXT,
  agent_phone TEXT,
  territory TEXT,
  country_name TEXT,
  expires_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $inspect$
DECLARE
  v_invite public.agent_invite_tokens%ROWTYPE;
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN
    RETURN QUERY SELECT 'NOT_FOUND'::TEXT, NULL::TEXT, NULL::TEXT, NULL::TEXT,
                        NULL::TEXT, NULL::TEXT, NULL::TIMESTAMPTZ;
    RETURN;
  END IF;

  SELECT i.* INTO v_invite
    FROM public.agent_invite_tokens AS i
   WHERE i.token_hash = p_token_hash
   LIMIT 1;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'NOT_FOUND'::TEXT, NULL::TEXT, NULL::TEXT, NULL::TEXT,
                        NULL::TEXT, NULL::TEXT, NULL::TIMESTAMPTZ;
  ELSIF v_invite.used_at IS NOT NULL THEN
    RETURN QUERY SELECT 'USED'::TEXT, NULL::TEXT, NULL::TEXT, NULL::TEXT,
                        NULL::TEXT, NULL::TEXT, v_invite.expires_at;
  ELSIF v_invite.revoked_at IS NOT NULL THEN
    RETURN QUERY SELECT 'REVOKED'::TEXT, NULL::TEXT, NULL::TEXT, NULL::TEXT,
                        NULL::TEXT, NULL::TEXT, v_invite.expires_at;
  ELSIF v_invite.expires_at <= pg_catalog.clock_timestamp() THEN
    RETURN QUERY SELECT 'EXPIRED'::TEXT, NULL::TEXT, NULL::TEXT, NULL::TEXT,
                        NULL::TEXT, NULL::TEXT, v_invite.expires_at;
  ELSE
    RETURN QUERY SELECT 'READY'::TEXT, v_invite.agent_id, v_invite.agent_name,
                        v_invite.agent_phone, v_invite.territory, v_invite.country_name,
                        v_invite.expires_at;
  END IF;
END
$inspect$;

CREATE OR REPLACE FUNCTION public.redeem_agent_invitation(
  p_token_hash TEXT,
  p_name TEXT,
  p_phone TEXT,
  p_city TEXT
)
RETURNS TABLE (outcome TEXT, user_id UUID, agent_id TEXT, pending_approval BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $redeem$
DECLARE
  v_invite public.agent_invite_tokens%ROWTYPE;
  v_user_id UUID;
  v_name TEXT;
  v_city TEXT;
BEGIN
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN
    RETURN QUERY SELECT 'NOT_FOUND'::TEXT, NULL::UUID, NULL::TEXT, FALSE;
    RETURN;
  END IF;

  SELECT i.* INTO v_invite
    FROM public.agent_invite_tokens AS i
   WHERE i.token_hash = p_token_hash
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'NOT_FOUND'::TEXT, NULL::UUID, NULL::TEXT, FALSE;
    RETURN;
  ELSIF v_invite.used_at IS NOT NULL THEN
    RETURN QUERY SELECT 'USED'::TEXT, NULL::UUID, NULL::TEXT, FALSE;
    RETURN;
  ELSIF v_invite.revoked_at IS NOT NULL THEN
    RETURN QUERY SELECT 'REVOKED'::TEXT, NULL::UUID, NULL::TEXT, FALSE;
    RETURN;
  ELSIF v_invite.expires_at <= pg_catalog.clock_timestamp() THEN
    RETURN QUERY SELECT 'EXPIRED'::TEXT, NULL::UUID, NULL::TEXT, FALSE;
    RETURN;
  END IF;

  IF p_phone IS NULL OR p_phone !~ '^\+[1-9][0-9]{7,14}$' THEN
    RETURN QUERY SELECT 'INVALID_PHONE'::TEXT, NULL::UUID, NULL::TEXT, FALSE;
    RETURN;
  END IF;

  v_name := COALESCE(NULLIF(pg_catalog.btrim(p_name), ''), v_invite.agent_name);
  v_city := COALESCE(NULLIF(pg_catalog.btrim(p_city), ''), v_invite.territory);

  INSERT INTO public.app_users (
    id, email, phone, display_name, user_role, salon_id, agent_id, is_active
  )
  VALUES (
    pg_catalog.gen_random_uuid(),
    v_invite.agent_id || '@agent.workcraft.local',
    p_phone,
    v_name,
    'AGENT'::public.workcraft_role,
    NULL,
    v_invite.agent_id,
    FALSE
  )
  ON CONFLICT (phone) DO NOTHING
  RETURNING id INTO v_user_id;

  IF v_user_id IS NULL THEN
    RETURN QUERY SELECT 'PHONE_CONFLICT'::TEXT, NULL::UUID, NULL::TEXT, FALSE;
    RETURN;
  END IF;

  INSERT INTO public.agent_profiles (
    agent_id, user_id, display_name, phone, territory, country_name, status,
    commission_setup_pct, commission_recurring_pct, created_by
  )
  VALUES (
    v_invite.agent_id, v_user_id, v_name, p_phone, v_city, v_invite.country_name,
    'PENDING_APPROVAL', 0, 0, COALESCE(NULLIF(v_invite.created_by, ''), 'FOUNDER')
  );

  UPDATE public.agent_invite_tokens
     SET used_at = pg_catalog.clock_timestamp()
   WHERE token_hash = p_token_hash;

  RETURN QUERY SELECT 'PENDING'::TEXT, v_user_id, v_invite.agent_id, TRUE;
END
$redeem$;

ALTER FUNCTION public.inspect_agent_invitation(TEXT)
  OWNER TO workcraft_agent_invite_fn_owner;
ALTER FUNCTION public.redeem_agent_invitation(TEXT, TEXT, TEXT, TEXT)
  OWNER TO workcraft_agent_invite_fn_owner;
REVOKE CREATE ON SCHEMA public FROM workcraft_agent_invite_fn_owner;

-- Remove inherited/default EXECUTE access from every non-owner role. The only
-- grant below is to the runtime role provided and validated in preflight.
DO $function_acl$
DECLARE
  v_runtime_role TEXT := current_setting('workcraft.p0_1_verified_runtime_role');
  v_function REGPROCEDURE;
  v_grantee RECORD;
BEGIN
  FOREACH v_function IN ARRAY ARRAY[
    'public.inspect_agent_invitation(text)'::REGPROCEDURE,
    'public.redeem_agent_invitation(text,text,text,text)'::REGPROCEDURE
  ]
  LOOP
    FOR v_grantee IN
      SELECT DISTINCT r.rolname
        FROM pg_catalog.pg_proc AS p
        CROSS JOIN LATERAL pg_catalog.aclexplode(
          COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))
        ) AS acl
        JOIN pg_catalog.pg_roles AS r ON r.oid = acl.grantee
       WHERE p.oid = v_function::OID
         AND acl.privilege_type = 'EXECUTE'
         AND r.rolname <> 'workcraft_agent_invite_fn_owner'
         AND r.rolname <> v_runtime_role
    LOOP
      EXECUTE pg_catalog.format('REVOKE ALL ON FUNCTION %s FROM %I', v_function, v_grantee.rolname);
    END LOOP;
    EXECUTE pg_catalog.format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', v_function);
    EXECUTE pg_catalog.format('GRANT EXECUTE ON FUNCTION %s TO %I', v_function, v_runtime_role);
  END LOOP;
  EXECUTE pg_catalog.format('GRANT USAGE ON SCHEMA public TO %I', v_runtime_role);
END
$function_acl$;

COMMIT;
