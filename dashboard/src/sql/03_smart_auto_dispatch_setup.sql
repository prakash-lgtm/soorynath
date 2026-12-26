-- ============================================================================
-- SORYNTH — SMART AUTO-DISPATCH, HEARTBEAT & AUTO-REASSIGNMENT MIGRATION
-- Safe, idempotent migration for local/staging PostgreSQL.
-- Preserves emergencies.assigned_operator_id and emergencies.assigned_team_id.
-- ============================================================================

BEGIN;

-- 1. Operator presence, location & capacity columns on public.operator_profiles
ALTER TABLE public.operator_profiles
  ADD COLUMN IF NOT EXISTS last_seen_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_latitude double precision,
  ADD COLUMN IF NOT EXISTS last_longitude double precision,
  ADD COLUMN IF NOT EXISTS last_assigned_at timestamptz,
  ADD COLUMN IF NOT EXISTS max_concurrent_emergencies integer NOT NULL DEFAULT 1;

CREATE INDEX IF NOT EXISTS idx_operator_profiles_last_seen
  ON public.operator_profiles (last_seen_at);

-- 2. Dispatch tracking columns on public.emergencies (preserving existing fields)
ALTER TABLE public.emergencies
  ADD COLUMN IF NOT EXISTS assignment_state text NOT NULL DEFAULT 'PENDING',
  ADD COLUMN IF NOT EXISTS assigned_at timestamptz,
  ADD COLUMN IF NOT EXISTS assignment_expires_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_emergencies_dispatch_pending
  ON public.emergencies (status, assignment_expires_at)
  WHERE status = 'PENDING';

-- 3. Dedicated assignment & escalation history table
CREATE TABLE IF NOT EXISTS public.emergency_assignment_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  emergency_id uuid NOT NULL REFERENCES public.emergencies(id) ON DELETE CASCADE,
  department_id uuid REFERENCES public.departments(id) ON DELETE SET NULL,
  operator_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  action text NOT NULL CHECK (
    action IN (
      'AUTO_ASSIGNED',
      'ACCEPTED',
      'REJECTED',
      'TIMED_OUT',
      'OFFLINE_REASSIGNED',
      'LEAVE_REASSIGNED',
      'MANUAL_OVERRIDE',
      'NO_OPERATOR_AVAILABLE'
    )
  ),
  reason text,
  performed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_assignment_history_emergency
  ON public.emergency_assignment_history (emergency_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_assignment_history_operator
  ON public.emergency_assignment_history (operator_id, action);

ALTER TABLE public.emergency_assignment_history ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.emergency_assignment_history FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.emergency_assignment_history TO authenticated, service_role;
GRANT ALL ON TABLE public.emergency_assignment_history TO service_role;

DROP POLICY IF EXISTS "Assignment history select policy" ON public.emergency_assignment_history;
CREATE POLICY "Assignment history select policy"
  ON public.emergency_assignment_history
  FOR SELECT
  TO authenticated
  USING (
    public.is_super_admin(auth.uid())
    OR (department_id IS NOT NULL AND public.has_department_access(department_id))
    OR operator_id = auth.uid()
  );

-- 4. Department mapping helper (uses actual local department_code values)
CREATE OR REPLACE FUNCTION public.map_emergency_type_to_department_code(p_type text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE upper(COALESCE(p_type, ''))
    WHEN 'FIRE' THEN 'FIRE'
    WHEN 'MEDICAL' THEN 'HEALTH'
    WHEN 'LOST_STRANDED' THEN 'COASTAL'
    WHEN 'NATURAL_DISASTER' THEN 'DISASTER_MANAGEMENT'
    WHEN 'ACCIDENT' THEN 'POLICE'
    ELSE NULL
  END;
$$;

-- 5. Haversine distance helper (in km) for proximity scoring
CREATE OR REPLACE FUNCTION public.haversine_km(
  lat1 double precision,
  lon1 double precision,
  lat2 double precision,
  lon2 double precision
)
RETURNS double precision
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN lat1 IS NULL OR lon1 IS NULL OR lat2 IS NULL OR lon2 IS NULL THEN 999999.0
    ELSE 6371.0 * 2.0 * asin(
      LEAST(
        1.0,
        sqrt(
          power(sin(radians(lat2 - lat1) / 2.0), 2) +
          cos(radians(lat1)) * cos(radians(lat2)) *
          power(sin(radians(lon2 - lon1) / 2.0), 2)
        )
      )
    )
  END;
$$;

-- 6. Operator Heartbeat RPC (tracks active presence; stale after 90s)
CREATE OR REPLACE FUNCTION public.operator_heartbeat(
  p_latitude double precision DEFAULT NULL,
  p_longitude double precision DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_now timestamptz := pg_catalog.now();
BEGIN
  IF v_uid IS NULL THEN
    RETURN pg_catalog.jsonb_build_object('success', false, 'error', 'Authentication required');
  END IF;

  UPDATE public.operator_profiles
  SET last_seen_at = v_now,
      last_latitude = CASE
        WHEN p_latitude IS NOT NULL AND p_longitude IS NOT NULL
         AND p_latitude BETWEEN -90 AND 90 AND p_longitude BETWEEN -180 AND 180
         AND NOT (p_latitude = 0 AND p_longitude = 0)
        THEN p_latitude
        ELSE last_latitude
      END,
      last_longitude = CASE
        WHEN p_latitude IS NOT NULL AND p_longitude IS NOT NULL
         AND p_latitude BETWEEN -90 AND 90 AND p_longitude BETWEEN -180 AND 180
         AND NOT (p_latitude = 0 AND p_longitude = 0)
        THEN p_longitude
        ELSE last_longitude
      END
  WHERE user_id = v_uid;

  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('success', false, 'error', 'Operator profile not found');
  END IF;

  RETURN pg_catalog.jsonb_build_object('success', true, 'last_seen_at', v_now);
END;
$$;

REVOKE ALL ON FUNCTION public.operator_heartbeat(double precision, double precision) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.operator_heartbeat(double precision, double precision) TO authenticated, service_role;

-- 7. Core Smart Auto-Assign Function
CREATE OR REPLACE FUNCTION public.auto_assign_emergency(
  p_emergency_id uuid,
  p_trigger_reason text DEFAULT 'INITIAL_DISPATCH'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_em record;
  v_dept_code text;
  v_dept_id uuid;
  v_best_op uuid;
  v_now timestamptz := pg_catalog.now();
BEGIN
  SELECT id, emergency_code, emergency_type, status, latitude, longitude, assigned_operator_id
  INTO v_em
  FROM public.emergencies
  WHERE id = p_emergency_id;

  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('success', false, 'error', 'Emergency not found');
  END IF;

  IF upper(COALESCE(v_em.status::text, '')) IN ('RESOLVED', 'CANCELLED', 'IN_ACTION', 'IN_PROGRESS', 'ACKNOWLEDGED') THEN
    RETURN pg_catalog.jsonb_build_object('success', true, 'skipped', true, 'reason', 'Emergency already handled');
  END IF;

  -- Resolve target department (existing assignment or emergency_type mapping)
  SELECT eda.department_id
  INTO v_dept_id
  FROM public.emergency_department_assignments eda
  WHERE eda.emergency_id = p_emergency_id
  ORDER BY eda.assigned_at ASC
  LIMIT 1;

  IF v_dept_id IS NULL THEN
    v_dept_code := public.map_emergency_type_to_department_code(v_em.emergency_type::text);
    IF v_dept_code IS NOT NULL THEN
      SELECT d.id
      INTO v_dept_id
      FROM public.departments d
      WHERE upper(d.department_code) = v_dept_code
        AND d.is_active = TRUE
      LIMIT 1;
    END IF;
  END IF;

  IF v_dept_id IS NOT NULL THEN
    INSERT INTO public.emergency_department_assignments (emergency_id, department_id, assignment_status)
    VALUES (p_emergency_id, v_dept_id, 'PENDING')
    ON CONFLICT (emergency_id, department_id) DO NOTHING;
  END IF;

  -- OTHER or unmapped department goes straight to Admin/Department Head queue
  IF v_dept_id IS NULL THEN
    UPDATE public.emergencies
    SET assigned_operator_id = NULL,
        assignment_state = 'NO_ELIGIBLE_OPERATOR',
        assigned_at = NULL,
        assignment_expires_at = NULL
    WHERE id = p_emergency_id;

    INSERT INTO public.emergency_assignment_history (emergency_id, department_id, operator_id, action, reason)
    VALUES (p_emergency_id, NULL, NULL, 'NO_OPERATOR_AVAILABLE', COALESCE(p_trigger_reason, 'Unmapped emergency type'));

    RETURN pg_catalog.jsonb_build_object('success', true, 'assigned_operator_id', NULL, 'assignment_state', 'NO_ELIGIBLE_OPERATOR');
  END IF;

  -- Select best eligible operator in the target department:
  -- 1. Active & AVAILABLE
  -- 2. Live heartbeat within last 90 seconds (not stale/backgrounded)
  -- 3. Active workload < max_concurrent_emergencies (default 1)
  -- 4. Not previously rejected/timed out/offline-reassigned for this SOS
  -- Ranked by: active workload ASC -> distance ASC -> oldest last_assigned_at ASC
  SELECT op.user_id
  INTO v_best_op
  FROM public.operator_profiles op
  JOIN public.department_memberships dm
    ON dm.user_id = op.user_id
  JOIN public.departments d
    ON d.id = dm.department_id
  WHERE dm.department_id = v_dept_id
    AND d.is_active = TRUE
    AND op.status = 'active'
    AND lower(COALESCE(op.role, '')) IN ('operator', 'responder', 'rescue_operator')
    AND upper(COALESCE(op.availability_status, '')) = 'AVAILABLE'
    AND op.last_seen_at IS NOT NULL
    AND op.last_seen_at >= (v_now - interval '90 seconds')
    AND (
      SELECT COUNT(*)
      FROM public.emergencies e2
      WHERE e2.assigned_operator_id = op.user_id
        AND e2.id <> p_emergency_id
        AND upper(COALESCE(e2.status::text, '')) NOT IN ('RESOLVED', 'CANCELLED')
    ) < COALESCE(op.max_concurrent_emergencies, 1)
    AND NOT EXISTS (
      SELECT 1
      FROM public.emergency_assignment_history h
      WHERE h.emergency_id = p_emergency_id
        AND h.operator_id = op.user_id
        AND h.action IN ('REJECTED', 'TIMED_OUT', 'OFFLINE_REASSIGNED')
    )
  ORDER BY (
      SELECT COUNT(*)
      FROM public.emergencies e2
      WHERE e2.assigned_operator_id = op.user_id
        AND e2.id <> p_emergency_id
        AND upper(COALESCE(e2.status::text, '')) NOT IN ('RESOLVED', 'CANCELLED')
    ) ASC,
    public.haversine_km(v_em.latitude, v_em.longitude, op.last_latitude, op.last_longitude) ASC,
    COALESCE(op.last_assigned_at, '1970-01-01'::timestamptz) ASC,
    op.created_at ASC
  LIMIT 1;

  IF v_best_op IS NOT NULL THEN
    UPDATE public.emergencies
    SET assigned_operator_id = v_best_op,
        assignment_state = 'AUTO_ASSIGNED',
        assigned_at = v_now,
        assignment_expires_at = v_now + interval '2 minutes'
    WHERE id = p_emergency_id;

    UPDATE public.operator_profiles
    SET last_assigned_at = v_now
    WHERE user_id = v_best_op;

    INSERT INTO public.emergency_assignment_history (
      emergency_id, department_id, operator_id, action, reason
    ) VALUES (
      p_emergency_id, v_dept_id, v_best_op, 'AUTO_ASSIGNED', p_trigger_reason
    );

    INSERT INTO public.emergency_updates (emergency_id, new_status, note)
    VALUES (
      p_emergency_id,
      v_em.status,
      'Smart auto-dispatched to eligible department operator (' || COALESCE(p_trigger_reason, 'INITIAL_DISPATCH') || ')'
    );

    RETURN pg_catalog.jsonb_build_object(
      'success', true,
      'assigned_operator_id', v_best_op,
      'department_id', v_dept_id,
      'assignment_state', 'AUTO_ASSIGNED'
    );
  END IF;

  -- No eligible operator available -> never silently fail; escalate to Department Head & Admin
  UPDATE public.emergencies
  SET assigned_operator_id = NULL,
      assignment_state = 'NO_ELIGIBLE_OPERATOR',
      assigned_at = NULL,
      assignment_expires_at = NULL
  WHERE id = p_emergency_id;

  INSERT INTO public.emergency_assignment_history (
    emergency_id, department_id, operator_id, action, reason
  ) VALUES (
    p_emergency_id, v_dept_id, NULL, 'NO_OPERATOR_AVAILABLE', p_trigger_reason
  );

  INSERT INTO public.emergency_updates (emergency_id, new_status, note)
  VALUES (
    p_emergency_id,
    v_em.status,
    'URGENT: No online/available operator in target department. Escalated to Department Head & Admin.'
  );

  RETURN pg_catalog.jsonb_build_object(
    'success', true,
    'assigned_operator_id', NULL,
    'department_id', v_dept_id,
    'assignment_state', 'NO_ELIGIBLE_OPERATOR'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.auto_assign_emergency(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.auto_assign_emergency(uuid, text) TO service_role;

-- 8. Update BEFORE INSERT trigger to route new SOS via smart criteria
CREATE OR REPLACE FUNCTION public.trg_auto_route_new_sos()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_dept_code text;
  v_dept_id uuid;
  v_op_id uuid;
  v_now timestamptz := pg_catalog.now();
BEGIN
  IF upper(COALESCE(NEW.emergency_type::text, '')) = 'OTHER' THEN
    NEW.assigned_operator_id := NULL;
    NEW.assignment_state := 'NO_ELIGIBLE_OPERATOR';
    RETURN NEW;
  END IF;

  IF NEW.assigned_operator_id IS NULL
     AND NEW.status IN ('PENDING', 'STORED', 'TRANSMITTING', 'RELAYED', 'DELIVERED') THEN

    v_dept_code := public.map_emergency_type_to_department_code(NEW.emergency_type::text);
    IF v_dept_code IS NOT NULL THEN
      SELECT d.id INTO v_dept_id
      FROM public.departments d
      WHERE upper(d.department_code) = v_dept_code AND d.is_active = TRUE
      LIMIT 1;
    END IF;

    IF v_dept_id IS NOT NULL THEN
      SELECT op.user_id
      INTO v_op_id
      FROM public.operator_profiles op
      JOIN public.department_memberships dm ON dm.user_id = op.user_id
      WHERE dm.department_id = v_dept_id
        AND op.status = 'active'
        AND lower(COALESCE(op.role, '')) IN ('operator', 'responder', 'rescue_operator')
        AND upper(COALESCE(op.availability_status, '')) = 'AVAILABLE'
        AND op.last_seen_at IS NOT NULL
        AND op.last_seen_at >= (v_now - interval '90 seconds')
        AND (
          SELECT COUNT(*)
          FROM public.emergencies e2
          WHERE e2.assigned_operator_id = op.user_id
            AND upper(COALESCE(e2.status::text, '')) NOT IN ('RESOLVED', 'CANCELLED')
        ) < COALESCE(op.max_concurrent_emergencies, 1)
      ORDER BY (
          SELECT COUNT(*)
          FROM public.emergencies e2
          WHERE e2.assigned_operator_id = op.user_id
            AND upper(COALESCE(e2.status::text, '')) NOT IN ('RESOLVED', 'CANCELLED')
        ) ASC,
        public.haversine_km(NEW.latitude, NEW.longitude, op.last_latitude, op.last_longitude) ASC,
        COALESCE(op.last_assigned_at, '1970-01-01'::timestamptz) ASC,
        op.created_at ASC
      LIMIT 1;
    END IF;

    IF v_op_id IS NOT NULL THEN
      NEW.assigned_operator_id := v_op_id;
      NEW.assignment_state := 'AUTO_ASSIGNED';
      NEW.assigned_at := v_now;
      NEW.assignment_expires_at := v_now + interval '2 minutes';
    ELSE
      NEW.assigned_operator_id := NULL;
      NEW.assignment_state := 'NO_ELIGIBLE_OPERATOR';
      NEW.assigned_at := NULL;
      NEW.assignment_expires_at := NULL;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- AFTER INSERT trigger to record department assignment + initial dispatch history
CREATE OR REPLACE FUNCTION public.trg_record_initial_sos_dispatch_fn()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_dept_code text;
  v_dept_id uuid;
BEGIN
  v_dept_code := public.map_emergency_type_to_department_code(NEW.emergency_type::text);
  IF v_dept_code IS NOT NULL THEN
    SELECT d.id INTO v_dept_id
    FROM public.departments d
    WHERE upper(d.department_code) = v_dept_code AND d.is_active = TRUE
    LIMIT 1;
  END IF;

  IF v_dept_id IS NOT NULL THEN
    INSERT INTO public.emergency_department_assignments (emergency_id, department_id, assignment_status)
    VALUES (NEW.id, v_dept_id, 'PENDING')
    ON CONFLICT (emergency_id, department_id) DO NOTHING;
  END IF;

  IF NEW.assigned_operator_id IS NOT NULL THEN
    UPDATE public.operator_profiles
    SET last_assigned_at = COALESCE(NEW.assigned_at, pg_catalog.now())
    WHERE user_id = NEW.assigned_operator_id;

    INSERT INTO public.emergency_assignment_history (
      emergency_id, department_id, operator_id, action, reason
    ) VALUES (
      NEW.id, v_dept_id, NEW.assigned_operator_id, 'AUTO_ASSIGNED', 'INITIAL_DISPATCH'
    );
  ELSIF NEW.assignment_state = 'NO_ELIGIBLE_OPERATOR' THEN
    INSERT INTO public.emergency_assignment_history (
      emergency_id, department_id, operator_id, action, reason
    ) VALUES (
      NEW.id, v_dept_id, NULL, 'NO_OPERATOR_AVAILABLE', 'No online/available operator at SOS creation'
    );
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_record_initial_sos_dispatch ON public.emergencies;
CREATE TRIGGER trg_record_initial_sos_dispatch
  AFTER INSERT ON public.emergencies
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_record_initial_sos_dispatch_fn();

-- 9. Department Head / Admin Manual Override RPC
CREATE OR REPLACE FUNCTION public.department_assign_operator(
  p_emergency_id uuid,
  p_operator_id uuid,
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_is_admin boolean;
  v_caller_dept uuid;
  v_op record;
  v_em record;
  v_now timestamptz := pg_catalog.now();
BEGIN
  IF v_caller IS NULL THEN
    RETURN pg_catalog.jsonb_build_object('success', false, 'error', 'Authentication required');
  END IF;

  v_is_admin := public.is_super_admin(v_caller);
  IF NOT v_is_admin AND NOT public.is_department_admin(v_caller) THEN
    RETURN pg_catalog.jsonb_build_object('success', false, 'error', 'Department Head or Admin access required');
  END IF;

  SELECT id, emergency_code, status INTO v_em
  FROM public.emergencies WHERE id = p_emergency_id;
  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('success', false, 'error', 'Emergency not found');
  END IF;

  SELECT op.user_id, op.full_name, op.employee_id, op.status, op.availability_status, dm.department_id
  INTO v_op
  FROM public.operator_profiles op
  LEFT JOIN public.department_memberships dm ON dm.user_id = op.user_id
  WHERE op.user_id = p_operator_id
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('success', false, 'error', 'Target operator not found');
  END IF;

  IF NOT v_is_admin THEN
    v_caller_dept := public.get_user_department_id(v_caller);
    IF v_caller_dept IS NULL OR v_op.department_id IS DISTINCT FROM v_caller_dept THEN
      RETURN pg_catalog.jsonb_build_object('success', false, 'error', 'Cannot assign operator from another department');
    END IF;
    IF upper(COALESCE(v_op.availability_status, '')) <> 'AVAILABLE' OR v_op.status <> 'active' THEN
      RETURN pg_catalog.jsonb_build_object('success', false, 'error', 'Operator is not AVAILABLE');
    END IF;
  END IF;

  IF v_op.department_id IS NOT NULL THEN
    INSERT INTO public.emergency_department_assignments (emergency_id, department_id, assignment_status)
    VALUES (p_emergency_id, v_op.department_id, 'PENDING')
    ON CONFLICT (emergency_id, department_id) DO NOTHING;
  END IF;

  UPDATE public.emergencies
  SET assigned_operator_id = p_operator_id,
      assignment_state = 'MANUAL_OVERRIDE',
      assigned_at = v_now,
      assignment_expires_at = NULL,
      updated_at = v_now
  WHERE id = p_emergency_id;

  UPDATE public.operator_profiles
  SET last_assigned_at = v_now
  WHERE user_id = p_operator_id;

  INSERT INTO public.emergency_assignment_history (
    emergency_id, department_id, operator_id, action, reason, performed_by
  ) VALUES (
    p_emergency_id, v_op.department_id, p_operator_id, 'MANUAL_OVERRIDE', p_note, v_caller
  );

  INSERT INTO public.emergency_updates (emergency_id, new_status, note, updated_by_user_id)
  VALUES (
    p_emergency_id,
    v_em.status,
    'Manually assigned to ' || v_op.full_name || ' (' || v_op.employee_id || ')' ||
      CASE WHEN p_note IS NOT NULL AND length(trim(p_note)) > 0 THEN ': ' || trim(p_note) ELSE '' END,
    v_caller
  );

  PERFORM public.log_audit_event(
    'EMERGENCY_ASSIGNED',
    'EMERGENCY',
    v_em.emergency_code,
    pg_catalog.jsonb_build_object(
      'action', 'MANUAL_OVERRIDE',
      'emergency_id', p_emergency_id,
      'assigned_operator_id', p_operator_id,
      'department_id', v_op.department_id,
      'note', p_note
    )
  );

  RETURN pg_catalog.jsonb_build_object('success', true, 'assigned_operator_id', p_operator_id);
END;
$$;

REVOKE ALL ON FUNCTION public.department_assign_operator(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.department_assign_operator(uuid, uuid, text) TO authenticated, service_role;

-- 10. Operator Reject / Decline SOS RPC -> auto-reassigns to next eligible operator
CREATE OR REPLACE FUNCTION public.operator_reject_sos(
  p_emergency_id uuid,
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_em record;
  v_dept_id uuid;
  v_result jsonb;
BEGIN
  IF v_caller IS NULL THEN
    RETURN pg_catalog.jsonb_build_object('success', false, 'error', 'Authentication required');
  END IF;

  SELECT id, emergency_code, status, assigned_operator_id
  INTO v_em
  FROM public.emergencies
  WHERE id = p_emergency_id;

  IF NOT FOUND THEN
    RETURN pg_catalog.jsonb_build_object('success', false, 'error', 'Emergency not found');
  END IF;

  IF v_em.assigned_operator_id IS DISTINCT FROM v_caller THEN
    RETURN pg_catalog.jsonb_build_object('success', false, 'error', 'Emergency is not assigned to you');
  END IF;

  v_dept_id := public.get_user_department_id(v_caller);

  INSERT INTO public.emergency_assignment_history (
    emergency_id, department_id, operator_id, action, reason, performed_by
  ) VALUES (
    p_emergency_id, v_dept_id, v_caller, 'REJECTED', COALESCE(p_reason, 'Operator declined assignment'), v_caller
  );

  UPDATE public.emergencies
  SET assigned_operator_id = NULL,
      assignment_state = 'PENDING',
      assigned_at = NULL,
      assignment_expires_at = NULL
  WHERE id = p_emergency_id;

  INSERT INTO public.emergency_updates (emergency_id, new_status, note, updated_by_user_id)
  VALUES (
    p_emergency_id,
    v_em.status,
    'Assigned operator declined SOS. Auto-reassigning to next eligible operator.' ||
      CASE WHEN p_reason IS NOT NULL AND length(trim(p_reason)) > 0 THEN ' Reason: ' || trim(p_reason) ELSE '' END,
    v_caller
  );

  PERFORM public.log_audit_event(
    'STATUS_CHANGED',
    'EMERGENCY',
    v_em.emergency_code,
    pg_catalog.jsonb_build_object('action', 'OPERATOR_REJECTED', 'emergency_id', p_emergency_id, 'operator_id', v_caller, 'reason', p_reason)
  );

  v_result := public.auto_assign_emergency(p_emergency_id, 'OPERATOR_REJECTED');
  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.operator_reject_sos(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.operator_reject_sos(uuid, text) TO authenticated, service_role;

-- 11. Auto-reassign PENDING emergencies when an operator goes ON_LEAVE / UNAVAILABLE / inactive
CREATE OR REPLACE FUNCTION public.trg_reassign_on_operator_unavailable_fn()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_em record;
  v_action text;
  v_dept_id uuid;
BEGIN
  IF (upper(COALESCE(OLD.availability_status, '')) = 'AVAILABLE' AND upper(COALESCE(NEW.availability_status, '')) <> 'AVAILABLE')
     OR (OLD.status = 'active' AND NEW.status <> 'active') THEN

    v_action := CASE
      WHEN upper(COALESCE(NEW.availability_status, '')) = 'ON_LEAVE' THEN 'LEAVE_REASSIGNED'
      ELSE 'OFFLINE_REASSIGNED'
    END;

    SELECT department_id INTO v_dept_id
    FROM public.department_memberships WHERE user_id = NEW.user_id LIMIT 1;

    FOR v_em IN
      SELECT id, status
      FROM public.emergencies
      WHERE assigned_operator_id = NEW.user_id
        AND status = 'PENDING'
    LOOP
      INSERT INTO public.emergency_assignment_history (
        emergency_id, department_id, operator_id, action, reason
      ) VALUES (
        v_em.id, v_dept_id, NEW.user_id, v_action,
        'Operator status changed to ' || COALESCE(NEW.availability_status, NEW.status)
      );

      UPDATE public.emergencies
      SET assigned_operator_id = NULL,
          assignment_state = 'PENDING',
          assigned_at = NULL,
          assignment_expires_at = NULL
      WHERE id = v_em.id;

      PERFORM public.auto_assign_emergency(v_em.id, v_action);
    END LOOP;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_reassign_on_operator_unavailable ON public.operator_profiles;
CREATE TRIGGER trg_reassign_on_operator_unavailable
  AFTER UPDATE OF availability_status, status ON public.operator_profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_reassign_on_operator_unavailable_fn();

-- 12. Timeout & Offline Reassignment Sweep (called by pg_cron every 1 minute)
CREATE OR REPLACE FUNCTION public.process_emergency_dispatch_timeouts()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_em record;
  v_count integer := 0;
  v_now timestamptz := pg_catalog.now();
  v_action text;
  v_dept_id uuid;
BEGIN
  FOR v_em IN
    SELECT e.id, e.assigned_operator_id, e.assignment_expires_at, op.last_seen_at
    FROM public.emergencies e
    LEFT JOIN public.operator_profiles op ON op.user_id = e.assigned_operator_id
    WHERE e.status = 'PENDING'
      AND e.assigned_operator_id IS NOT NULL
      AND (
        (e.assignment_expires_at IS NOT NULL AND e.assignment_expires_at <= v_now)
        OR (op.last_seen_at IS NULL OR op.last_seen_at < (v_now - interval '90 seconds'))
      )
  LOOP
    v_action := CASE
      WHEN v_em.last_seen_at IS NULL OR v_em.last_seen_at < (v_now - interval '90 seconds')
        THEN 'OFFLINE_REASSIGNED'
      ELSE 'TIMED_OUT'
    END;

    SELECT department_id INTO v_dept_id
    FROM public.department_memberships WHERE user_id = v_em.assigned_operator_id LIMIT 1;

    INSERT INTO public.emergency_assignment_history (
      emergency_id, department_id, operator_id, action, reason
    ) VALUES (
      v_em.id, v_dept_id, v_em.assigned_operator_id, v_action,
      CASE WHEN v_action = 'OFFLINE_REASSIGNED' THEN 'Heartbeat stale (>90s)' ELSE 'Acceptance timeout expired' END
    );

    UPDATE public.emergencies
    SET assigned_operator_id = NULL,
        assignment_state = 'PENDING',
        assigned_at = NULL,
        assignment_expires_at = NULL
    WHERE id = v_em.id;

    PERFORM public.auto_assign_emergency(v_em.id, v_action);
    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.process_emergency_dispatch_timeouts() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_emergency_dispatch_timeouts() TO service_role;

-- 13. Harden trigger function EXECUTE grants (not directly callable via RPC)
REVOKE ALL ON FUNCTION public.trg_auto_route_new_sos() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.trg_auto_route_new_sos() TO service_role;

REVOKE ALL ON FUNCTION public.trg_record_initial_sos_dispatch_fn() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.trg_record_initial_sos_dispatch_fn() TO service_role;

REVOKE ALL ON FUNCTION public.trg_reassign_on_operator_unavailable_fn() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.trg_reassign_on_operator_unavailable_fn() TO service_role;

-- 14. Protect max_concurrent_emergencies in prevent_operator_profile_tampering()
CREATE OR REPLACE FUNCTION public.prevent_operator_profile_tampering()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
    v_uid UUID := auth.uid();
BEGIN
    IF v_uid IS NULL OR public.is_super_admin(v_uid) THEN
        RETURN NEW;
    END IF;

    IF public.is_department_admin(v_uid) THEN
        IF OLD.department_id IS DISTINCT FROM public.get_user_department_id(v_uid) THEN
            RAISE EXCEPTION 'Security Policy Violation: Cross-department operator modification is forbidden.';
        END IF;
        IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
            RAISE EXCEPTION 'Security Policy Violation: user_id is immutable.';
        END IF;
        IF NEW.department_id IS DISTINCT FROM OLD.department_id THEN
            RAISE EXCEPTION 'Security Policy Violation: Department users cannot reassign operators to another department.';
        END IF;
        IF NEW.role IS DISTINCT FROM OLD.role THEN
            RAISE EXCEPTION 'Security Policy Violation: Department users cannot modify operator roles.';
        END IF;
        IF NEW.employee_id IS DISTINCT FROM OLD.employee_id THEN
            RAISE EXCEPTION 'Security Policy Violation: Department users cannot modify employee_id.';
        END IF;
        IF NEW.email IS DISTINCT FROM OLD.email THEN
            RAISE EXCEPTION 'Security Policy Violation: Department users cannot modify operator email.';
        END IF;
        IF NEW.max_concurrent_emergencies IS DISTINCT FROM OLD.max_concurrent_emergencies THEN
            RAISE EXCEPTION 'Security Policy Violation: Only Super Admin can modify max_concurrent_emergencies.';
        END IF;
        IF NEW.availability_status IS DISTINCT FROM OLD.availability_status THEN
            IF pg_catalog.current_setting('sorynth.availability_sync', true) IS DISTINCT FROM '1'
               OR NEW.availability_status IS DISTINCT FROM (
                   CASE WHEN EXISTS (
                       SELECT 1 FROM public.operator_leave_requests lr
                       WHERE lr.operator_id = NEW.user_id
                         AND lr.status IN ('APPROVED', 'CANCELLATION_PENDING', 'EARLY_RETURN_PENDING')
                         AND lr.start_date <= CURRENT_DATE
                         AND lr.end_date >= CURRENT_DATE
                   ) THEN 'ON_LEAVE' ELSE 'AVAILABLE' END
               )
            THEN
                RAISE EXCEPTION 'Security Policy Violation: Department users cannot modify availability_status directly.';
            END IF;
        END IF;
        RETURN NEW;
    END IF;

    IF NEW.user_id IS DISTINCT FROM OLD.user_id
       OR NEW.department_id IS DISTINCT FROM OLD.department_id
       OR NEW.role IS DISTINCT FROM OLD.role
       OR NEW.status IS DISTINCT FROM OLD.status
       OR NEW.employee_id IS DISTINCT FROM OLD.employee_id
       OR NEW.availability_status IS DISTINCT FROM OLD.availability_status
       OR NEW.max_concurrent_emergencies IS DISTINCT FROM OLD.max_concurrent_emergencies
    THEN
        RAISE EXCEPTION 'Security Policy Violation: Operators cannot modify clearance, department_id, role, status, capacity, or availability_status.';
    END IF;

    RETURN NEW;
END;
$function$;

-- 15. Allow trusted pg_cron/service_role and Department Head dispatch updates in prevent_operator_emergency_tampering()
CREATE OR REPLACE FUNCTION public.prevent_operator_emergency_tampering()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
    -- Super Admin, trusted postgres/pg_cron session, or service_role has full operational override
    IF public.is_super_admin(auth.uid())
       OR session_user IN ('postgres', 'supabase_admin')
       OR pg_catalog.current_setting('request.jwt.claim.role', true) = 'service_role'
    THEN
        RETURN NEW;
    END IF;

    -- Anonymous users cannot UPDATE emergencies under any circumstances
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Access Denied: Unauthenticated users cannot update emergencies.';
    END IF;

    -- Department Head: allowed to update dispatch assignment fields ONLY (no telemetry/coordinate tampering)
    IF public.is_department_admin(auth.uid()) THEN
        IF NEW.id IS DISTINCT FROM OLD.id
           OR NEW.emergency_code IS DISTINCT FROM OLD.emergency_code
           OR NEW.created_at IS DISTINCT FROM OLD.created_at
           OR NEW.user_id IS DISTINCT FROM OLD.user_id
           OR NEW.is_guest IS DISTINCT FROM OLD.is_guest
           OR NEW.emergency_type IS DISTINCT FROM OLD.emergency_type
           OR NEW.custom_message IS DISTINCT FROM OLD.custom_message
           OR NEW.latitude IS DISTINCT FROM OLD.latitude
           OR NEW.longitude IS DISTINCT FROM OLD.longitude
           OR NEW.sender_name IS DISTINCT FROM OLD.sender_name
           OR NEW.sender_phone IS DISTINCT FROM OLD.sender_phone
           OR NEW.communication_method IS DISTINCT FROM OLD.communication_method
        THEN
            RAISE EXCEPTION 'Security Policy Violation: Department users cannot modify distress telemetry, coordinates, or victim identity.';
        END IF;
        NEW.updated_at := pg_catalog.now();
        RETURN NEW;
    END IF;

    -- Case 1: Authenticated Citizen User (Incident Owner)
    IF NOT public.is_active_operator(auth.uid()) THEN
        IF OLD.user_id IS NOT NULL AND auth.uid() = OLD.user_id THEN
            IF NEW.status = 'CANCELLED' AND OLD.status NOT IN ('RESOLVED', 'CANCELLED')
               AND NEW.id = OLD.id
               AND NEW.emergency_code = OLD.emergency_code
               AND NEW.created_at = OLD.created_at
               AND NEW.user_id = OLD.user_id
               AND NEW.is_guest = OLD.is_guest
               AND NEW.emergency_type = OLD.emergency_type
               AND NEW.latitude = OLD.latitude
               AND NEW.longitude = OLD.longitude
               AND NEW.assigned_team_id IS NOT DISTINCT FROM OLD.assigned_team_id
               AND NEW.acknowledged_at IS NOT DISTINCT FROM OLD.acknowledged_at
               AND NEW.resolved_at IS NOT DISTINCT FROM OLD.resolved_at
            THEN
                NEW.updated_at := pg_catalog.now();
                RETURN NEW;
            ELSE
                RAISE EXCEPTION 'Security Policy Violation: Citizens may only cancel their own active emergencies and cannot modify dispatch fields, telemetry, or coordinates.';
            END IF;
        ELSE
            RAISE EXCEPTION 'Access Denied: Only active operators or incident owners can update emergencies.';
        END IF;
    END IF;

    -- Case 2: Active Operator
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.emergency_code IS DISTINCT FROM OLD.emergency_code
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
       OR NEW.user_id IS DISTINCT FROM OLD.user_id
       OR NEW.is_guest IS DISTINCT FROM OLD.is_guest
    THEN
        RAISE EXCEPTION 'Security Policy Violation: Core emergency identifiers and timestamps are strictly immutable.';
    END IF;

    IF NEW.emergency_type IS DISTINCT FROM OLD.emergency_type
       OR NEW.custom_message IS DISTINCT FROM OLD.custom_message
       OR NEW.latitude IS DISTINCT FROM OLD.latitude
       OR NEW.longitude IS DISTINCT FROM OLD.longitude
       OR NEW.sender_name IS DISTINCT FROM OLD.sender_name
       OR NEW.sender_phone IS DISTINCT FROM OLD.sender_phone
       OR NEW.communication_method IS DISTINCT FROM OLD.communication_method
    THEN
        RAISE EXCEPTION 'Security Policy Violation: Operators are not authorized to modify distress telemetry, coordinates, or victim identity.';
    END IF;

    IF NEW.acknowledged_at IS DISTINCT FROM OLD.acknowledged_at
       AND OLD.acknowledged_at IS NOT NULL
    THEN
        RAISE EXCEPTION 'Security Policy Violation: acknowledged_at timestamp cannot be modified once set.';
    END IF;

    IF NEW.resolved_at IS DISTINCT FROM OLD.resolved_at
       AND OLD.resolved_at IS NOT NULL
    THEN
        RAISE EXCEPTION 'Security Policy Violation: resolved_at timestamp cannot be modified once set.';
    END IF;

    IF NEW.status = 'ACKNOWLEDGED' AND OLD.status != 'ACKNOWLEDGED' THEN
        NEW.acknowledged_at := COALESCE(OLD.acknowledged_at, pg_catalog.now());
    END IF;

    IF NEW.status = 'RESOLVED' AND OLD.status != 'RESOLVED' THEN
        NEW.resolved_at := COALESCE(OLD.resolved_at, pg_catalog.now());
    END IF;

    NEW.updated_at := pg_catalog.now();
    RETURN NEW;
END;
$function$;

COMMIT;

-- Idempotent pg_cron schedule for every-minute timeout/offline reassignment
DO $$
DECLARE
  v_job_id bigint;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    SELECT jobid INTO v_job_id FROM cron.job WHERE jobname = 'sorynth_dispatch_timeout_sweep' LIMIT 1;
    IF v_job_id IS NOT NULL THEN
      PERFORM cron.unschedule(v_job_id);
    END IF;
    PERFORM cron.schedule(
      'sorynth_dispatch_timeout_sweep',
      '* * * * *',
      'SELECT public.process_emergency_dispatch_timeouts();'
    );
  END IF;
END;
$$;
