BEGIN;

ALTER TABLE public.booking_audit_log
  DROP CONSTRAINT IF EXISTS booking_audit_log_action_check;

ALTER TABLE public.booking_audit_log
  ADD CONSTRAINT booking_audit_log_action_check
  CHECK (
    action IN (
      'CREATED',
      'RESCHEDULED',
      'CANCELED',
      'IN_CHAIR',
      'COMPLETED',
      'NO_SHOW'
    )
  );

COMMIT;
