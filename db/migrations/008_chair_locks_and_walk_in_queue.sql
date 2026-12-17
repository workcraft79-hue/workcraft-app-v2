-- Migration 008: Harden indexes and scoped RLS policies for chair locks (stylist_leaves) and walk_in_queue

CREATE INDEX IF NOT EXISTS idx_stylist_leaves_salon_type_window
  ON stylist_leaves (salon_id, lock_type, starts_at, ends_at);

CREATE INDEX IF NOT EXISTS idx_walk_in_queue_salon_status_pos
  ON walk_in_queue (salon_id, status, queue_position ASC, created_at DESC);

ALTER TABLE IF EXISTS stylist_leaves ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS walk_in_queue ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'stylist_leaves'
      AND policyname = 'stylist_leaves_owner_all'
  ) THEN
    CREATE POLICY stylist_leaves_owner_all ON stylist_leaves
      FOR ALL
      USING (
        current_setting('app.current_role', true) IN ('SALON_OWNER', 'FOUNDER')
        AND (
          current_setting('app.current_role', true) = 'FOUNDER'
          OR salon_id = current_setting('app.current_salon_id', true)
        )
      )
      WITH CHECK (
        current_setting('app.current_role', true) IN ('SALON_OWNER', 'FOUNDER')
        AND (
          current_setting('app.current_role', true) = 'FOUNDER'
          OR salon_id = current_setting('app.current_salon_id', true)
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'walk_in_queue'
      AND policyname = 'walk_in_queue_owner_all'
  ) THEN
    CREATE POLICY walk_in_queue_owner_all ON walk_in_queue
      FOR ALL
      USING (
        current_setting('app.current_role', true) IN ('SALON_OWNER', 'FOUNDER')
        AND (
          current_setting('app.current_role', true) = 'FOUNDER'
          OR salon_id = current_setting('app.current_salon_id', true)
        )
      )
      WITH CHECK (
        current_setting('app.current_role', true) IN ('SALON_OWNER', 'FOUNDER')
        AND (
          current_setting('app.current_role', true) = 'FOUNDER'
          OR salon_id = current_setting('app.current_salon_id', true)
        )
      );
  END IF;
END
$$;
