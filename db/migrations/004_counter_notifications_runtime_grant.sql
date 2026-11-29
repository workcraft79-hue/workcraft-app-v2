-- The staging application role needs to insert owner-facing notifications
-- after a customer reschedules or cancels a booking. RLS policies on this
-- table still enforce the signed PUBLIC_FLOW / SALON_OWNER / FOUNDER scopes.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'staging_app_role') THEN
    EXECUTE 'GRANT INSERT ON TABLE public.counter_notifications TO staging_app_role';
  END IF;
END
$$;
