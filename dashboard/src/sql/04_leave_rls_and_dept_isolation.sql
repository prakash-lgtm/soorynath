-- ============================================================================
-- SORYNTH — DEPARTMENT EMERGENCY ISOLATION & LEAVE ACCESS RESTRICTION RLS
-- Enforces backend-level isolation for:
--   1. Department users (own department emergencies only)
--   2. Operators on approved leave (blocked from querying emergencies)
--   3. Idempotent acknowledged_at handling in prevent_operator_emergency_tampering()
-- ============================================================================

BEGIN;

-- 1. Ensure is_operator_available_for_dashboard blocks ON_LEAVE / CANCELLATION_PENDING / EARLY_RETURN_PENDING
CREATE OR REPLACE FUNCTION public.is_operator_available_for_dashboard(p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.operator_profiles op
    WHERE op.user_id = p_user_id
      AND op.status = 'active'
      AND upper(COALESCE(op.availability_status, 'AVAILABLE')) IN ('AVAILABLE', 'LEAVE_PENDING')
  );
$$;

-- 2. Enforce strict Department Isolation & Leave Access Restriction on public.emergencies SELECT
DROP POLICY IF EXISTS "Emergencies select policy" ON public.emergencies;
CREATE POLICY "Emergencies select policy"
  ON public.emergencies
  FOR SELECT
  TO authenticated
  USING (
    public.is_super_admin(auth.uid())
    OR (
      public.is_department_admin(auth.uid())
      AND (
        EXISTS (
          SELECT 1
          FROM public.emergency_department_assignments eda
          WHERE eda.emergency_id = emergencies.id
            AND eda.department_id = public.get_user_department_id(auth.uid())
        )
        OR EXISTS (
          SELECT 1
          FROM public.department_memberships dm
          WHERE dm.user_id = emergencies.assigned_operator_id
            AND dm.department_id = public.get_user_department_id(auth.uid())
        )
      )
    )
    OR (
      public.is_active_operator(auth.uid())
      AND public.is_operator_available_for_dashboard(auth.uid())
      AND emergencies.assigned_operator_id = auth.uid()
    )
  );

-- 2b. Tighten UPDATE policy: operators can update ONLY their own assigned emergencies (while not on leave)
DROP POLICY IF EXISTS "Emergencies update policy" ON public.emergencies;
CREATE POLICY "Emergencies update policy"
  ON public.emergencies
  FOR UPDATE
  TO authenticated
  USING (
    public.is_super_admin(auth.uid())
    OR (
      public.is_department_admin(auth.uid())
      AND (
        EXISTS (
          SELECT 1
          FROM public.emergency_department_assignments eda
          WHERE eda.emergency_id = emergencies.id
            AND eda.department_id = public.get_user_department_id(auth.uid())
        )
        OR EXISTS (
          SELECT 1
          FROM public.department_memberships dm
          WHERE dm.user_id = emergencies.assigned_operator_id
            AND dm.department_id = public.get_user_department_id(auth.uid())
        )
      )
    )
    OR (
      public.is_active_operator(auth.uid())
      AND public.is_operator_available_for_dashboard(auth.uid())
      AND emergencies.assigned_operator_id = auth.uid()
    )
  )
  WITH CHECK (
    public.is_super_admin(auth.uid())
    OR public.is_department_admin(auth.uid())
    OR (
      public.is_active_operator(auth.uid())
      AND public.is_operator_available_for_dashboard(auth.uid())
      AND emergencies.assigned_operator_id = auth.uid()
      AND status = ANY (ARRAY['ACKNOWLEDGED'::public.emergency_status_enum, 'IN_ACTION'::public.emergency_status_enum, 'RESOLVED'::public.emergency_status_enum, 'CANCELLED'::public.emergency_status_enum, 'PENDING'::public.emergency_status_enum])
    )
  );

-- 2c. Scope emergency_updates visibility to emergencies the caller is authorized to read
DROP POLICY IF EXISTS "Emergency updates select policy" ON public.emergency_updates;
CREATE POLICY "Emergency updates select policy"
  ON public.emergency_updates
  FOR SELECT
  TO authenticated
  USING (
    public.is_super_admin(auth.uid())
    OR EXISTS (
      SELECT 1
      FROM public.emergencies e
      WHERE e.id = emergency_updates.emergency_id
    )
  );

-- 3. Make acknowledged_at / resolved_at idempotent on status transitions in prevent_operator_emergency_tampering()
CREATE OR REPLACE FUNCTION public.prevent_operator_emergency_tampering()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
    IF public.is_super_admin(auth.uid())
       OR session_user IN ('postgres', 'supabase_admin')
       OR pg_catalog.current_setting('request.jwt.claim.role', true) = 'service_role'
    THEN
        RETURN NEW;
    END IF;

    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Access Denied: Unauthenticated users cannot update emergencies.';
    END IF;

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

    -- Active operator must also not be on approved leave
    IF NOT public.is_operator_available_for_dashboard(auth.uid()) THEN
        RAISE EXCEPTION 'Access Denied: Operators on approved leave cannot modify operational emergencies.';
    END IF;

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

    -- Preserve original timestamps automatically once recorded
    IF OLD.acknowledged_at IS NOT NULL THEN
        NEW.acknowledged_at := OLD.acknowledged_at;
    ELSIF NEW.status = 'ACKNOWLEDGED' THEN
        NEW.acknowledged_at := pg_catalog.now();
    END IF;

    IF OLD.resolved_at IS NOT NULL THEN
        NEW.resolved_at := OLD.resolved_at;
    ELSIF NEW.status = 'RESOLVED' THEN
        NEW.resolved_at := pg_catalog.now();
    END IF;

    NEW.updated_at := pg_catalog.now();
    RETURN NEW;
END;
$function$;

COMMIT;
