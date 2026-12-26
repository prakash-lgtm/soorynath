-- ============================================================================
-- SORYNTH PRODUCTION ROLLOUT (PROPOSED - DO NOT EXECUTE WITHOUT APPROVAL)
-- Script 2: Harden RPC EXECUTE Permissions
--
-- Verifies:
--   1. sync_operator_leave_availability(uuid) is SECURITY DEFINER (owner postgres)
--      and called internally by trg_sync_leave_availability_fn() (SECURITY DEFINER),
--      so revoking authenticated/anon/PUBLIC EXECUTE preserves leave triggers.
--   2. is_operator_available_for_dashboard(uuid) is revoked from PUBLIC/anon
--      and granted only to authenticated, service_role (called by RLS policies).
-- ============================================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

DO $$
DECLARE
    v_sync_secdef boolean;
    v_trg_secdef  boolean;
BEGIN
    SELECT prosecdef INTO v_sync_secdef
    FROM pg_proc
    WHERE oid = 'public.sync_operator_leave_availability(uuid)'::regprocedure;

    SELECT prosecdef INTO v_trg_secdef
    FROM pg_proc
    WHERE oid = 'public.trg_sync_leave_availability_fn()'::regprocedure;

    IF NOT COALESCE(v_sync_secdef, false) OR NOT COALESCE(v_trg_secdef, false) THEN
        RAISE EXCEPTION 'Precondition failed: Leave sync functions must be SECURITY DEFINER before revoking authenticated EXECUTE.';
    END IF;
END $$;

REVOKE ALL ON FUNCTION public.sync_operator_leave_availability(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_operator_leave_availability(uuid) TO service_role;

REVOKE ALL ON FUNCTION public.is_operator_available_for_dashboard(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_operator_available_for_dashboard(uuid) TO authenticated, service_role;

COMMIT;
