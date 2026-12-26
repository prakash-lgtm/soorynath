-- ==============================================================================
-- SORYNTH - LEAVE MANAGEMENT & AUTOMATIC AVAILABILITY (MIGRATION 02)
-- File: dashboard/src/sql/02_leave_management_setup.sql
-- Prerequisite: dashboard/src/sql/01_department_rbac_setup.sql
-- ==============================================================================
-- Schema-Compatible, Single Canonical Leave System:
--   Reuses existing public.operator_leave_requests and public.operator_leave_audit_logs
--   (zero duplicate leave tables).
--   Preserves existing statuses:
--     PENDING, APPROVED, REJECTED, WITHDRAWN, CANCELLATION_PENDING, CANCELLED,
--     EARLY_RETURN_PENDING, EARLY_RETURNED, EXPIRED, OVERRIDDEN
--   Enforces:
--     - Direct REST INSERT/UPDATE/DELETE revoked from authenticated (RPCs only)
--     - Strict department-isolated SELECT RLS
--     - Server-side availability sync & pg_cron daily expiration at 00:05 UTC
-- ==============================================================================

-- 1. EXTEND CANONICAL PUBLIC.OPERATOR_LEAVE_REQUESTS
CREATE TABLE IF NOT EXISTS public.operator_leave_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    operator_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    employee_id VARCHAR,
    operator_name VARCHAR,
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    reason TEXT NOT NULL,
    status VARCHAR NOT NULL DEFAULT 'PENDING',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT leave_dates_valid CHECK (end_date >= start_date)
);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'operator_leave_requests' AND column_name = 'department_id'
    ) THEN
        ALTER TABLE public.operator_leave_requests
            ADD COLUMN department_id UUID REFERENCES public.departments(id) ON DELETE RESTRICT;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'operator_leave_requests' AND column_name = 'leave_type'
    ) THEN
        ALTER TABLE public.operator_leave_requests
            ADD COLUMN leave_type VARCHAR(30) NOT NULL DEFAULT 'OTHER';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'operator_leave_requests' AND column_name = 'review_remark'
    ) THEN
        ALTER TABLE public.operator_leave_requests ADD COLUMN review_remark TEXT;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'operator_leave_requests' AND column_name = 'admin_override_reason'
    ) THEN
        ALTER TABLE public.operator_leave_requests ADD COLUMN admin_override_reason TEXT;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'operator_leave_requests' AND column_name = 'admin_override_by'
    ) THEN
        ALTER TABLE public.operator_leave_requests
            ADD COLUMN admin_override_by UUID REFERENCES auth.users(id) ON DELETE SET NULL;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'operator_leave_requests' AND column_name = 'admin_override_at'
    ) THEN
        ALTER TABLE public.operator_leave_requests ADD COLUMN admin_override_at TIMESTAMPTZ;
    END IF;
END $$;

-- Backfill department_id for any existing leave rows from operator_profiles
UPDATE public.operator_leave_requests lr
SET department_id = op.department_id
FROM public.operator_profiles op
WHERE lr.operator_id = op.user_id
  AND lr.department_id IS NULL
  AND op.department_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_operator_leave_requests_dept ON public.operator_leave_requests(department_id);
CREATE INDEX IF NOT EXISTS idx_operator_leave_requests_dates ON public.operator_leave_requests(start_date, end_date);

-- 2. EXTEND CANONICAL PUBLIC.OPERATOR_LEAVE_AUDIT_LOGS
CREATE TABLE IF NOT EXISTS public.operator_leave_audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    operator_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    leave_request_id UUID REFERENCES public.operator_leave_requests(id) ON DELETE SET NULL,
    actor_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
    action VARCHAR NOT NULL,
    details TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'operator_leave_audit_logs' AND column_name = 'department_id'
    ) THEN
        ALTER TABLE public.operator_leave_audit_logs
            ADD COLUMN department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'operator_leave_audit_logs' AND column_name = 'actor_role'
    ) THEN
        ALTER TABLE public.operator_leave_audit_logs ADD COLUMN actor_role VARCHAR(30);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'operator_leave_audit_logs' AND column_name = 'previous_status'
    ) THEN
        ALTER TABLE public.operator_leave_audit_logs ADD COLUMN previous_status VARCHAR(30);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'operator_leave_audit_logs' AND column_name = 'new_status'
    ) THEN
        ALTER TABLE public.operator_leave_audit_logs ADD COLUMN new_status VARCHAR(30);
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_operator_leave_audit_dept ON public.operator_leave_audit_logs(department_id);
CREATE INDEX IF NOT EXISTS idx_operator_leave_audit_created ON public.operator_leave_audit_logs(created_at DESC);

-- 3. AUTOMATIC AVAILABILITY & EXPIRATION ENGINE (SERVER-SIDE)
CREATE OR REPLACE FUNCTION public.sync_operator_leave_availability(
    p_operator_id UUID DEFAULT NULL
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_updated_count INTEGER := 0;
    v_row RECORD;
    v_has_active_leave BOOLEAN;
    v_target_availability TEXT;
    v_current_availability TEXT;
BEGIN
    -- Step A: Expire any approved/active leaves whose end_date has passed (never alters PENDING or REJECTED)
    FOR v_row IN (
        SELECT id, operator_id, department_id, status
        FROM public.operator_leave_requests
        WHERE (p_operator_id IS NULL OR operator_id = p_operator_id)
          AND status IN ('APPROVED', 'CANCELLATION_PENDING', 'EARLY_RETURN_PENDING')
          AND end_date < CURRENT_DATE
    ) LOOP
        UPDATE public.operator_leave_requests
        SET status = 'EXPIRED',
            updated_at = NOW()
        WHERE id = v_row.id
          AND status IN ('APPROVED', 'CANCELLATION_PENDING', 'EARLY_RETURN_PENDING');

        IF FOUND THEN
            INSERT INTO public.operator_leave_audit_logs (
                leave_request_id, operator_id, department_id,
                actor_id, actor_role, action, previous_status, new_status, details
            ) VALUES (
                v_row.id, v_row.operator_id, v_row.department_id,
                NULL, 'SYSTEM', 'AUTO_EXPIRED', v_row.status, 'EXPIRED',
                'Leave end date passed; automatically marked EXPIRED.'
            );
        END IF;
    END LOOP;

    -- Step B: Recompute availability_status only when changed (prevents duplicate updates)
    FOR v_row IN (
        SELECT user_id, availability_status
        FROM public.operator_profiles
        WHERE (p_operator_id IS NULL OR user_id = p_operator_id)
          AND LOWER(COALESCE(role, '')) NOT IN ('admin', 'super_admin', 'department')
    ) LOOP
        SELECT EXISTS (
            SELECT 1 FROM public.operator_leave_requests lr
            WHERE lr.operator_id = v_row.user_id
              AND lr.status IN ('APPROVED', 'CANCELLATION_PENDING', 'EARLY_RETURN_PENDING')
              AND lr.start_date <= CURRENT_DATE
              AND lr.end_date >= CURRENT_DATE
        ) INTO v_has_active_leave;

        v_target_availability := CASE WHEN v_has_active_leave THEN 'ON_LEAVE' ELSE 'AVAILABLE' END;
        v_current_availability := COALESCE(v_row.availability_status, 'AVAILABLE');

        IF v_current_availability IS DISTINCT FROM v_target_availability THEN
            PERFORM pg_catalog.set_config('sorynth.availability_sync', '1', true);
            UPDATE public.operator_profiles
            SET availability_status = v_target_availability,
                availability_updated_at = NOW()
            WHERE user_id = v_row.user_id
              AND availability_status IS DISTINCT FROM v_target_availability;
            PERFORM pg_catalog.set_config('sorynth.availability_sync', '0', true);

            v_updated_count := v_updated_count + 1;
        END IF;
    END LOOP;

    RETURN v_updated_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_sync_leave_availability_fn()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF pg_catalog.pg_trigger_depth() > 1 THEN
        RETURN COALESCE(NEW, OLD);
    END IF;

    PERFORM public.sync_operator_leave_availability(COALESCE(NEW.operator_id, OLD.operator_id));
    RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_leave_request_availability_sync ON public.operator_leave_requests;
CREATE TRIGGER trg_leave_request_availability_sync
AFTER INSERT OR UPDATE ON public.operator_leave_requests
FOR EACH ROW
EXECUTE FUNCTION public.trg_sync_leave_availability_fn();

-- 4. OPERATOR LEAVE RPCS
CREATE OR REPLACE FUNCTION public.operator_apply_leave(
    p_leave_type TEXT,
    p_start_date DATE,
    p_end_date DATE,
    p_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_dept_id UUID;
    v_emp_id TEXT;
    v_op_name TEXT;
    v_leave public.operator_leave_requests%ROWTYPE;
    v_overlap BOOLEAN;
BEGIN
    IF NOT public.is_active_operator(v_uid) THEN
        RAISE EXCEPTION 'Access Denied: Only active operators can apply for leave.';
    END IF;

    v_dept_id := public.get_user_department_id(v_uid);
    IF v_dept_id IS NULL THEN
        RAISE EXCEPTION 'Configuration Error: Operator is not assigned to any department.';
    END IF;

    SELECT employee_id, full_name INTO v_emp_id, v_op_name
    FROM public.operator_profiles
    WHERE user_id = v_uid;

    IF p_end_date < p_start_date THEN
        RAISE EXCEPTION 'Validation Error: End date cannot be earlier than start date.';
    END IF;

    IF LENGTH(TRIM(COALESCE(p_reason, ''))) < 3 THEN
        RAISE EXCEPTION 'Validation Error: Please provide a valid leave reason.';
    END IF;

    SELECT EXISTS (
        SELECT 1 FROM public.operator_leave_requests
        WHERE operator_id = v_uid
          AND status IN ('PENDING', 'APPROVED', 'CANCELLATION_PENDING', 'EARLY_RETURN_PENDING')
          AND daterange(start_date, end_date, '[]') && daterange(p_start_date, p_end_date, '[]')
    ) INTO v_overlap;

    IF v_overlap THEN
        RAISE EXCEPTION 'Validation Error: Overlapping leave request already exists for the selected dates.';
    END IF;

    INSERT INTO public.operator_leave_requests (
        operator_id, department_id, employee_id, operator_name,
        leave_type, start_date, end_date, reason, status
    ) VALUES (
        v_uid, v_dept_id, v_emp_id, v_op_name,
        UPPER(TRIM(p_leave_type)), p_start_date, p_end_date, TRIM(p_reason), 'PENDING'
    ) RETURNING * INTO v_leave;

    INSERT INTO public.operator_leave_audit_logs (
        leave_request_id, operator_id, department_id,
        actor_id, actor_role, action, previous_status, new_status, details
    ) VALUES (
        v_leave.id, v_uid, v_dept_id,
        v_uid, 'RESCUE_OPERATOR', 'APPLIED', NULL, 'PENDING', v_leave.reason
    );

    RETURN jsonb_build_object('success', true, 'leave', to_jsonb(v_leave));
END;
$$;

CREATE OR REPLACE FUNCTION public.operator_cancel_pending_leave(
    p_leave_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_leave public.operator_leave_requests%ROWTYPE;
BEGIN
    SELECT * INTO v_leave FROM public.operator_leave_requests WHERE id = p_leave_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Leave request not found.';
    END IF;
    IF v_leave.operator_id IS DISTINCT FROM v_uid THEN
        RAISE EXCEPTION 'Access Denied: You can only cancel your own leave requests.';
    END IF;
    IF v_leave.status <> 'PENDING' THEN
        RAISE EXCEPTION 'Invalid Action: Only PENDING leave requests can be cancelled directly.';
    END IF;

    UPDATE public.operator_leave_requests
    SET status = 'WITHDRAWN',
        updated_at = NOW()
    WHERE id = p_leave_id
    RETURNING * INTO v_leave;

    INSERT INTO public.operator_leave_audit_logs (
        leave_request_id, operator_id, department_id,
        actor_id, actor_role, action, previous_status, new_status, details
    ) VALUES (
        v_leave.id, v_uid, v_leave.department_id,
        v_uid, 'RESCUE_OPERATOR', 'WITHDRAWN', 'PENDING', 'WITHDRAWN', 'Withdrawn by operator while pending.'
    );

    RETURN jsonb_build_object('success', true, 'leave', to_jsonb(v_leave));
END;
$$;

CREATE OR REPLACE FUNCTION public.operator_request_leave_cancellation(
    p_leave_id UUID,
    p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_leave public.operator_leave_requests%ROWTYPE;
BEGIN
    SELECT * INTO v_leave FROM public.operator_leave_requests WHERE id = p_leave_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Leave request not found.';
    END IF;
    IF v_leave.operator_id IS DISTINCT FROM v_uid THEN
        RAISE EXCEPTION 'Access Denied: You can only request cancellation for your own leave.';
    END IF;
    IF v_leave.status <> 'APPROVED' THEN
        RAISE EXCEPTION 'Invalid Action: Cancellation request is only available for APPROVED leaves.';
    END IF;

    UPDATE public.operator_leave_requests
    SET status = 'CANCELLATION_PENDING',
        cancellation_reason = NULLIF(TRIM(COALESCE(p_reason, '')), ''),
        cancellation_requested_at = NOW(),
        updated_at = NOW()
    WHERE id = p_leave_id
    RETURNING * INTO v_leave;

    INSERT INTO public.operator_leave_audit_logs (
        leave_request_id, operator_id, department_id,
        actor_id, actor_role, action, previous_status, new_status, details
    ) VALUES (
        v_leave.id, v_uid, v_leave.department_id,
        v_uid, 'RESCUE_OPERATOR', 'CANCELLATION_REQUESTED', 'APPROVED', 'CANCELLATION_PENDING',
        COALESCE(v_leave.cancellation_reason, 'Operator requested cancellation of approved leave.')
    );

    RETURN jsonb_build_object('success', true, 'leave', to_jsonb(v_leave));
END;
$$;

CREATE OR REPLACE FUNCTION public.operator_request_early_return(
    p_leave_id UUID,
    p_early_return_date DATE,
    p_reason TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_leave public.operator_leave_requests%ROWTYPE;
BEGIN
    SELECT * INTO v_leave FROM public.operator_leave_requests WHERE id = p_leave_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Leave request not found.';
    END IF;
    IF v_leave.operator_id IS DISTINCT FROM v_uid THEN
        RAISE EXCEPTION 'Access Denied: You can only request early return for your own leave.';
    END IF;
    IF v_leave.status <> 'APPROVED' THEN
        RAISE EXCEPTION 'Invalid Action: Early return is only available for APPROVED leaves.';
    END IF;
    IF p_early_return_date < v_leave.start_date OR p_early_return_date > v_leave.end_date THEN
        RAISE EXCEPTION 'Validation Error: Early return date must fall within the approved leave period.';
    END IF;

    UPDATE public.operator_leave_requests
    SET status = 'EARLY_RETURN_PENDING',
        early_return_date = p_early_return_date,
        early_return_reason = NULLIF(TRIM(COALESCE(p_reason, '')), ''),
        early_return_requested_at = NOW(),
        updated_at = NOW()
    WHERE id = p_leave_id
    RETURNING * INTO v_leave;

    INSERT INTO public.operator_leave_audit_logs (
        leave_request_id, operator_id, department_id,
        actor_id, actor_role, action, previous_status, new_status, details
    ) VALUES (
        v_leave.id, v_uid, v_leave.department_id,
        v_uid, 'RESCUE_OPERATOR', 'EARLY_RETURN_REQUESTED', 'APPROVED', 'EARLY_RETURN_PENDING',
        COALESCE(v_leave.early_return_reason, 'Early return requested for ' || p_early_return_date::TEXT)
    );

    RETURN jsonb_build_object('success', true, 'leave', to_jsonb(v_leave));
END;
$$;

-- 5. DEPARTMENT REVIEW RPC
CREATE OR REPLACE FUNCTION public.department_review_leave(
    p_leave_id UUID,
    p_decision TEXT,
    p_remark TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_leave public.operator_leave_requests%ROWTYPE;
    v_prev_status TEXT;
    v_new_status TEXT;
    v_audit_action TEXT;
    v_actor_role TEXT;
BEGIN
    IF NOT (public.is_super_admin(v_uid) OR public.is_department_admin(v_uid)) THEN
        RAISE EXCEPTION 'Access Denied: Only Department Admin or Super Admin can review leave requests.';
    END IF;

    SELECT * INTO v_leave FROM public.operator_leave_requests WHERE id = p_leave_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Leave request not found.';
    END IF;

    IF NOT public.is_super_admin(v_uid) THEN
        IF v_leave.department_id IS DISTINCT FROM public.get_user_department_id(v_uid) THEN
            RAISE EXCEPTION 'Access Denied: Cross-department leave review is forbidden.';
        END IF;
        v_actor_role := 'DEPARTMENT';
    ELSE
        v_actor_role := 'SUPER_ADMIN';
    END IF;

    v_prev_status := v_leave.status;

    IF v_prev_status = 'PENDING' AND UPPER(p_decision) = 'APPROVE' THEN
        v_new_status := 'APPROVED';
        v_audit_action := 'APPROVED';
    ELSIF v_prev_status = 'PENDING' AND UPPER(p_decision) = 'REJECT' THEN
        v_new_status := 'REJECTED';
        v_audit_action := 'REJECTED';
    ELSIF v_prev_status = 'CANCELLATION_PENDING' AND UPPER(p_decision) = 'APPROVE_CANCELLATION' THEN
        v_new_status := 'CANCELLED';
        v_audit_action := 'CANCELLATION_APPROVED';
    ELSIF v_prev_status = 'CANCELLATION_PENDING' AND UPPER(p_decision) = 'REJECT_CANCELLATION' THEN
        v_new_status := 'APPROVED';
        v_audit_action := 'CANCELLATION_REJECTED';
    ELSIF v_prev_status = 'EARLY_RETURN_PENDING' AND UPPER(p_decision) = 'APPROVE_EARLY_RETURN' THEN
        v_new_status := 'EARLY_RETURNED';
        v_audit_action := 'EARLY_RETURN_APPROVED';
    ELSIF v_prev_status = 'EARLY_RETURN_PENDING' AND UPPER(p_decision) = 'REJECT_EARLY_RETURN' THEN
        v_new_status := 'APPROVED';
        v_audit_action := 'EARLY_RETURN_REJECTED';
    ELSE
        RAISE EXCEPTION 'Invalid State Transition: Decision % cannot be applied to status %.', p_decision, v_prev_status;
    END IF;

    UPDATE public.operator_leave_requests
    SET status = v_new_status,
        review_remark = COALESCE(NULLIF(TRIM(COALESCE(p_remark, '')), ''), review_remark),
        rejection_reason = CASE
            WHEN v_audit_action = 'REJECTED' THEN NULLIF(TRIM(COALESCE(p_remark, '')), '')
            ELSE rejection_reason
        END,
        reviewed_by = v_uid,
        reviewed_at = NOW(),
        end_date = CASE
            WHEN v_audit_action = 'EARLY_RETURN_APPROVED' AND early_return_date IS NOT NULL
            THEN LEAST(end_date, early_return_date)
            ELSE end_date
        END,
        updated_at = NOW()
    WHERE id = p_leave_id
    RETURNING * INTO v_leave;

    INSERT INTO public.operator_leave_audit_logs (
        leave_request_id, operator_id, department_id,
        actor_id, actor_role, action, previous_status, new_status, details
    ) VALUES (
        v_leave.id, v_leave.operator_id, v_leave.department_id,
        v_uid, v_actor_role, v_audit_action, v_prev_status, v_new_status,
        NULLIF(TRIM(COALESCE(p_remark, '')), '')
    );

    RETURN jsonb_build_object('success', true, 'leave', to_jsonb(v_leave));
END;
$$;

-- 6. ADMIN EMERGENCY LEAVE OVERRIDE RPC (MANDATORY REASON)
CREATE OR REPLACE FUNCTION public.admin_emergency_leave_override(
    p_leave_id UUID,
    p_new_status TEXT,
    p_mandatory_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_leave public.operator_leave_requests%ROWTYPE;
    v_prev_status TEXT;
BEGIN
    IF NOT public.is_super_admin(v_uid) THEN
        RAISE EXCEPTION 'Access Denied: Only Super Admin can perform emergency leave overrides.';
    END IF;

    IF LENGTH(TRIM(COALESCE(p_mandatory_reason, ''))) < 5 THEN
        RAISE EXCEPTION 'Validation Error: Emergency leave override requires a mandatory reason (at least 5 characters).';
    END IF;

    IF UPPER(p_new_status) NOT IN ('APPROVED', 'REJECTED', 'CANCELLED', 'OVERRIDDEN', 'EXPIRED', 'EARLY_RETURNED') THEN
        RAISE EXCEPTION 'Validation Error: Invalid override target status %.', p_new_status;
    END IF;

    SELECT * INTO v_leave FROM public.operator_leave_requests WHERE id = p_leave_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Leave request not found.';
    END IF;

    v_prev_status := v_leave.status;

    UPDATE public.operator_leave_requests
    SET status = UPPER(p_new_status),
        admin_override_reason = TRIM(p_mandatory_reason),
        admin_override_by = v_uid,
        admin_override_at = NOW(),
        updated_at = NOW()
    WHERE id = p_leave_id
    RETURNING * INTO v_leave;

    INSERT INTO public.operator_leave_audit_logs (
        leave_request_id, operator_id, department_id,
        actor_id, actor_role, action, previous_status, new_status, details
    ) VALUES (
        v_leave.id, v_leave.operator_id, v_leave.department_id,
        v_uid, 'SUPER_ADMIN', 'ADMIN_OVERRIDE', v_prev_status, v_leave.status,
        TRIM(p_mandatory_reason)
    );

    RETURN jsonb_build_object('success', true, 'leave', to_jsonb(v_leave));
END;
$$;

-- 7. STRICT RLS POLICIES FOR CANONICAL LEAVE TABLES (NO DIRECT CLIENT WRITES)
ALTER TABLE public.operator_leave_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operator_leave_audit_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.operator_leave_requests FROM anon, PUBLIC;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.operator_leave_requests FROM authenticated;
GRANT SELECT ON public.operator_leave_requests TO authenticated;

REVOKE ALL ON public.operator_leave_audit_logs FROM anon, PUBLIC;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.operator_leave_audit_logs FROM authenticated;
GRANT SELECT ON public.operator_leave_audit_logs TO authenticated;

DROP POLICY IF EXISTS "Leave requests insert policy" ON public.operator_leave_requests;
DROP POLICY IF EXISTS "Leave requests update policy" ON public.operator_leave_requests;
DROP POLICY IF EXISTS "Leave requests select policy" ON public.operator_leave_requests;
CREATE POLICY "Leave requests select policy"
    ON public.operator_leave_requests FOR SELECT
    TO authenticated
    USING (
        public.is_super_admin(auth.uid())
        OR (
            public.is_department_admin(auth.uid())
            AND department_id = public.get_user_department_id(auth.uid())
        )
        OR operator_id = auth.uid()
    );

DROP POLICY IF EXISTS "Leave audit select policy" ON public.operator_leave_audit_logs;
DROP POLICY IF EXISTS "Leave audit logs select policy" ON public.operator_leave_audit_logs;
CREATE POLICY "Leave audit logs select policy"
    ON public.operator_leave_audit_logs FOR SELECT
    TO authenticated
    USING (
        public.is_super_admin(auth.uid())
        OR (
            public.is_department_admin(auth.uid())
            AND department_id = public.get_user_department_id(auth.uid())
        )
        OR operator_id = auth.uid()
    );

-- 8. FUNCTION GRANTS
REVOKE ALL ON FUNCTION public.sync_operator_leave_availability(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_operator_leave_availability(UUID) TO service_role;

REVOKE ALL ON FUNCTION public.operator_apply_leave(TEXT, DATE, DATE, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.operator_apply_leave(TEXT, DATE, DATE, TEXT) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.operator_cancel_pending_leave(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.operator_cancel_pending_leave(UUID) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.operator_request_leave_cancellation(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.operator_request_leave_cancellation(UUID, TEXT) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.operator_request_early_return(UUID, DATE, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.operator_request_early_return(UUID, DATE, TEXT) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.department_review_leave(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.department_review_leave(UUID, TEXT, TEXT) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_emergency_leave_override(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_emergency_leave_override(UUID, TEXT, TEXT) TO authenticated, service_role;

-- 9. IDEMPOTENT SCHEDULED LEAVE EXPIRATION (00:05 UTC DAILY VIA PG_CRON)
-- Manual Fallback: If pg_cron is not enabled on your Supabase project, enable pg_cron
-- in Supabase Dashboard -> Database -> Extensions, or configure a daily scheduled
-- Supabase Edge Function / external cron at 00:05 UTC calling:
--   SELECT public.sync_operator_leave_availability(NULL);
DO $$
DECLARE
    v_existing_job_id BIGINT;
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
        SELECT jobid INTO v_existing_job_id
        FROM cron.job
        WHERE jobname = 'sorynth_daily_leave_expiration'
        LIMIT 1;

        IF v_existing_job_id IS NOT NULL THEN
            PERFORM cron.unschedule(v_existing_job_id);
        END IF;

        PERFORM cron.schedule(
            'sorynth_daily_leave_expiration',
            '5 0 * * *',
            'SELECT public.sync_operator_leave_availability(NULL);'
        );
        RAISE NOTICE 'Scheduled pg_cron job sorynth_daily_leave_expiration at 00:05 UTC.';
    ELSE
        RAISE NOTICE 'pg_cron extension not enabled. Manual fallback required: schedule daily 00:05 UTC call to public.sync_operator_leave_availability(NULL).';
    END IF;
END $$;

NOTIFY pgrst, 'reload schema';
