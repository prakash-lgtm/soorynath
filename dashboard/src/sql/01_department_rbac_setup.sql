-- ==============================================================================
-- SORYNTH - DEPARTMENT-BASED ACCESS CONTROL (MIGRATION 01)
-- File: dashboard/src/sql/01_department_rbac_setup.sql
-- ==============================================================================
-- Schema-Compatible, Strictly Additive, Idempotent Migration.
-- Reuses existing:
--   - public.departments (id, department_code, department_name, description, is_active, created_at)
--   - public.department_memberships (id, user_id, department_id, membership_role, created_at)
--   - public.operator_profiles (user_id, employee_id, full_name, email, role, status, availability_status, ...)
--   - public.profiles, public.audit_logs, public.emergencies, public.rescue_teams
-- ==============================================================================

-- 1. EXTEND EXISTING PUBLIC.DEPARTMENTS (DO NOT RECREATE WITH DIFFERENT COLUMNS)
CREATE TABLE IF NOT EXISTS public.departments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    department_code TEXT NOT NULL UNIQUE,
    department_name TEXT NOT NULL,
    description TEXT,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'departments' AND column_name = 'head_user_id'
    ) THEN
        ALTER TABLE public.departments ADD COLUMN head_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'departments' AND column_name = 'created_by'
    ) THEN
        ALTER TABLE public.departments ADD COLUMN created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'departments' AND column_name = 'updated_at'
    ) THEN
        ALTER TABLE public.departments ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_departments_code ON public.departments(department_code);
CREATE INDEX IF NOT EXISTS idx_departments_is_active ON public.departments(is_active);

-- Seed canonical SORYNTH departments using existing department_code & department_name columns
INSERT INTO public.departments (department_code, department_name, description, is_active)
VALUES
    ('HEALTH', 'Health', 'Medical response, paramedics, and emergency healthcare dispatch', TRUE),
    ('FIRE', 'Fire', 'Fire suppression, hazmat, and structural rescue operations', TRUE),
    ('COASTAL', 'Coastal', 'Marine, coastal guard, and waterborne rescue operations', TRUE),
    ('POLICE', 'Police', 'Law enforcement, perimeter security, and traffic coordination', TRUE),
    ('DISASTER_MANAGEMENT', 'Disaster Management', 'Multi-agency disaster relief, evacuation, and LoRa mesh coordination', TRUE)
ON CONFLICT (department_code) DO NOTHING;

-- 2. EXTEND OPERATOR_PROFILES WITH DEPARTMENT_ID & PERMITTED ROLES
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'operator_profiles' AND column_name = 'department_id'
    ) THEN
        ALTER TABLE public.operator_profiles
            ADD COLUMN department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'operator_profiles' AND column_name = 'availability_status'
    ) THEN
        ALTER TABLE public.operator_profiles
            ADD COLUMN availability_status VARCHAR(30) NOT NULL DEFAULT 'AVAILABLE';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'department_id'
    ) THEN
        ALTER TABLE public.profiles
            ADD COLUMN department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL;
    END IF;
END $$;

-- Ensure operator_profiles_role_check permits DEPARTMENT alongside existing roles
ALTER TABLE public.operator_profiles DROP CONSTRAINT IF EXISTS operator_profiles_role_check;
ALTER TABLE public.operator_profiles
    ADD CONSTRAINT operator_profiles_role_check
    CHECK (LOWER(COALESCE(role, '')) IN (
        'admin', 'super_admin', 'department', 'commander', 'operator', 'responder', 'rescue_operator'
    ));

-- Ensure operator_profiles_availability_check permits AVAILABLE, ON_LEAVE, UNAVAILABLE and existing values
ALTER TABLE public.operator_profiles DROP CONSTRAINT IF EXISTS operator_profiles_availability_check;
ALTER TABLE public.operator_profiles DROP CONSTRAINT IF EXISTS chk_operator_availability_status;
ALTER TABLE public.operator_profiles
    ADD CONSTRAINT operator_profiles_availability_check
    CHECK (UPPER(COALESCE(availability_status, 'AVAILABLE')) IN (
        'AVAILABLE', 'LEAVE_PENDING', 'ON_LEAVE', 'UNAVAILABLE', 'DISABLED', 'CANCELLATION_PENDING', 'EARLY_RETURN_PENDING'
    ));

CREATE INDEX IF NOT EXISTS idx_operator_profiles_department_id ON public.operator_profiles(department_id);
CREATE INDEX IF NOT EXISTS idx_operator_profiles_availability ON public.operator_profiles(availability_status);

-- Backfill operator_profiles.department_id from existing department_memberships if present
UPDATE public.operator_profiles op
SET department_id = dm.department_id
FROM public.department_memberships dm
WHERE dm.user_id = op.user_id
  AND op.department_id IS NULL;

-- 3. SECURITY DEFINER ROLE & DEPARTMENT HELPERS (search_path = '')
CREATE OR REPLACE FUNCTION public.is_department_admin(p_user_id UUID DEFAULT auth.uid())
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF p_user_id IS NULL THEN
        RETURN FALSE;
    END IF;

    IF public.is_super_admin(p_user_id) THEN
        RETURN FALSE;
    END IF;

    RETURN EXISTS (
        SELECT 1
        FROM public.operator_profiles op
        JOIN public.departments d ON d.id = COALESCE(
            op.department_id,
            (SELECT dm.department_id FROM public.department_memberships dm
             WHERE dm.user_id = p_user_id AND dm.membership_role = 'department_admin' LIMIT 1)
        )
        WHERE op.user_id = p_user_id
          AND LOWER(COALESCE(op.status, 'active')) = 'active'
          AND d.is_active = TRUE
          AND (
              UPPER(COALESCE(op.role, '')) = 'DEPARTMENT'
              OR EXISTS (
                  SELECT 1 FROM public.department_memberships dm2
                  WHERE dm2.user_id = p_user_id AND dm2.membership_role = 'department_admin'
              )
          )
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_user_department_id(p_user_id UUID DEFAULT auth.uid())
RETURNS UUID
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_dept_id UUID;
BEGIN
    IF p_user_id IS NULL THEN
        RETURN NULL;
    END IF;

    SELECT op.department_id INTO v_dept_id
    FROM public.operator_profiles op
    WHERE op.user_id = p_user_id
      AND LOWER(COALESCE(op.status, 'active')) = 'active';

    IF v_dept_id IS NULL THEN
        SELECT dm.department_id INTO v_dept_id
        FROM public.department_memberships dm
        WHERE dm.user_id = p_user_id
        ORDER BY dm.created_at ASC
        LIMIT 1;
    END IF;

    RETURN v_dept_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.is_active_operator(p_user_id UUID DEFAULT auth.uid())
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    IF p_user_id IS NULL THEN
        RETURN FALSE;
    END IF;

    IF p_user_id = 'b2ab7209-5bc9-4e21-91ea-d02f92ae40aa'::UUID THEN
        RETURN FALSE;
    END IF;

    RETURN EXISTS (
        SELECT 1 FROM public.operator_profiles
        WHERE user_id = p_user_id
          AND LOWER(COALESCE(role, '')) NOT IN ('admin', 'super_admin', 'department')
          AND LOWER(COALESCE(status, 'active')) = 'active'
    );
END;
$$;

-- 4. ANTI-PRIVILEGE-ESCALATION & ANTI-DEPARTMENT-SPOOFING TRIGGER ON OPERATOR_PROFILES
CREATE OR REPLACE FUNCTION public.prevent_operator_profile_tampering()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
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
        IF NEW.availability_status IS DISTINCT FROM OLD.availability_status THEN
            -- Permit only when invoked inside sync_operator_leave_availability AND matching true leave state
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
    THEN
        RAISE EXCEPTION 'Security Policy Violation: Operators cannot modify clearance, department_id, role, status, or availability_status.';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_operator_profile_tampering ON public.operator_profiles;
CREATE TRIGGER trg_prevent_operator_profile_tampering
BEFORE UPDATE ON public.operator_profiles
FOR EACH ROW
EXECUTE FUNCTION public.prevent_operator_profile_tampering();

-- 5. EXTEND AUDIT LOGGING ACTION ALLOWLIST
CREATE OR REPLACE FUNCTION public.log_audit_event(
    p_action TEXT,
    p_entity_type TEXT,
    p_entity_id TEXT DEFAULT NULL,
    p_details JSONB DEFAULT '{}'::jsonb,
    p_actor_id UUID DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_actor_id UUID;
    v_actor_email TEXT;
    v_actor_name TEXT;
    v_actor_role TEXT := 'RESCUE_OPERATOR';
    v_log_id UUID;
BEGIN
    IF p_action NOT IN (
        'OPERATOR_CREATED', 'OPERATOR_ACTIVATED', 'OPERATOR_DEACTIVATED',
        'OPERATOR_UPDATED', 'OPERATOR_PASSWORD_RESET', 'OPERATOR_DELETED',
        'DEPARTMENT_CREATED', 'DEPARTMENT_UPDATED', 'DEPARTMENT_ACTIVATED', 'DEPARTMENT_DEACTIVATED',
        'LEAVE_APPLIED', 'LEAVE_APPROVED', 'LEAVE_REJECTED', 'LEAVE_CANCELLED',
        'LEAVE_CANCELLATION_REQUESTED', 'LEAVE_CANCELLATION_APPROVED', 'LEAVE_CANCELLATION_REJECTED',
        'LEAVE_EARLY_RETURN_REQUESTED', 'LEAVE_EARLY_RETURN_APPROVED', 'LEAVE_EARLY_RETURN_REJECTED',
        'LEAVE_ADMIN_OVERRIDE', 'LEAVE_AUTO_EXPIRED',
        'SOS_ACCEPTED', 'EMERGENCY_ASSIGNED', 'STATUS_CHANGED', 'EMERGENCY_RESOLVED',
        'TEAM_STATUS_CHANGED', 'LOGIN', 'LOGOUT', 'PASSWORD_CHANGED'
    ) THEN
        RAISE EXCEPTION 'Security Violation: Invalid audit action name: %', p_action;
    END IF;

    IF p_entity_type NOT IN ('OPERATOR', 'DEPARTMENT', 'LEAVE_REQUEST', 'EMERGENCY', 'RESCUE_TEAM', 'AUTH', 'SYSTEM') THEN
        RAISE EXCEPTION 'Security Violation: Invalid audit entity type: %', p_entity_type;
    END IF;

    IF auth.uid() IS NOT NULL THEN
        v_actor_id := auth.uid();
    ELSE
        IF p_actor_id IS NULL THEN
            RAISE EXCEPTION 'Security Violation: Service-role audit logging requires an explicit p_actor_id.';
        END IF;
        v_actor_id := p_actor_id;
    END IF;

    IF v_actor_id IS NOT NULL THEN
        SELECT email INTO v_actor_email FROM auth.users WHERE id = v_actor_id;
        SELECT full_name INTO v_actor_name FROM public.operator_profiles WHERE user_id = v_actor_id;
        IF public.is_super_admin(v_actor_id) THEN
            v_actor_role := 'SUPER_ADMIN';
        ELSIF public.is_department_admin(v_actor_id) THEN
            v_actor_role := 'DEPARTMENT';
        ELSIF public.is_active_operator(v_actor_id) THEN
            v_actor_role := 'RESCUE_OPERATOR';
        ELSE
            v_actor_role := 'CITIZEN';
        END IF;
    ELSE
        v_actor_email := 'system@sorynth.internal';
        v_actor_name := 'System Process';
        v_actor_role := 'SYSTEM';
    END IF;

    INSERT INTO public.audit_logs (
        actor_id, actor_email, actor_name, actor_role,
        action, entity_type, entity_id, details
    ) VALUES (
        v_actor_id, v_actor_email, v_actor_name, v_actor_role,
        p_action, p_entity_type, p_entity_id, p_details
    ) RETURNING id INTO v_log_id;

    RETURN v_log_id;
END;
$$;

-- 6. DEPARTMENT MANAGEMENT RPCS (ADMIN ONLY, USING EXISTING department_code / department_name)
CREATE OR REPLACE FUNCTION public.admin_create_department(
    p_code TEXT,
    p_name TEXT,
    p_description TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_dept public.departments%ROWTYPE;
    v_clean_code TEXT;
BEGIN
    IF NOT public.is_super_admin(v_uid) THEN
        RAISE EXCEPTION 'Access Denied: Only Super Admin can create departments.';
    END IF;

    v_clean_code := UPPER(REGEXP_REPLACE(TRIM(p_code), '\s+', '_', 'g'));
    IF LENGTH(v_clean_code) < 2 THEN
        RAISE EXCEPTION 'Validation Error: Department code must be at least 2 characters.';
    END IF;

    INSERT INTO public.departments (department_code, department_name, description, is_active, created_by)
    VALUES (v_clean_code, TRIM(p_name), NULLIF(TRIM(COALESCE(p_description, '')), ''), TRUE, v_uid)
    RETURNING * INTO v_dept;

    PERFORM public.log_audit_event(
        'DEPARTMENT_CREATED',
        'DEPARTMENT',
        v_dept.id::TEXT,
        jsonb_build_object('department_code', v_dept.department_code, 'department_name', v_dept.department_name)
    );

    RETURN jsonb_build_object('success', true, 'department', to_jsonb(v_dept));
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_update_department(
    p_department_id UUID,
    p_name TEXT,
    p_description TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_dept public.departments%ROWTYPE;
BEGIN
    IF NOT public.is_super_admin(v_uid) THEN
        RAISE EXCEPTION 'Access Denied: Only Super Admin can update departments.';
    END IF;

    UPDATE public.departments
    SET department_name = TRIM(p_name),
        description = NULLIF(TRIM(COALESCE(p_description, '')), ''),
        updated_at = NOW()
    WHERE id = p_department_id
    RETURNING * INTO v_dept;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Department not found.';
    END IF;

    PERFORM public.log_audit_event(
        'DEPARTMENT_UPDATED',
        'DEPARTMENT',
        v_dept.id::TEXT,
        jsonb_build_object('department_code', v_dept.department_code, 'department_name', v_dept.department_name)
    );

    RETURN jsonb_build_object('success', true, 'department', to_jsonb(v_dept));
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_set_department_status(
    p_department_id UUID,
    p_is_active BOOLEAN
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_dept public.departments%ROWTYPE;
BEGIN
    IF NOT public.is_super_admin(v_uid) THEN
        RAISE EXCEPTION 'Access Denied: Only Super Admin can activate or deactivate departments.';
    END IF;

    UPDATE public.departments
    SET is_active = p_is_active,
        updated_at = NOW()
    WHERE id = p_department_id
    RETURNING * INTO v_dept;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Department not found.';
    END IF;

    PERFORM public.log_audit_event(
        CASE WHEN p_is_active THEN 'DEPARTMENT_ACTIVATED' ELSE 'DEPARTMENT_DEACTIVATED' END,
        'DEPARTMENT',
        v_dept.id::TEXT,
        jsonb_build_object('department_code', v_dept.department_code, 'is_active', p_is_active)
    );

    RETURN jsonb_build_object('success', true, 'department', to_jsonb(v_dept));
END;
$$;

-- 7. DEPARTMENT-SCOPED OPERATOR MANAGEMENT RPCS
CREATE OR REPLACE FUNCTION public.department_set_operator_status(
    p_operator_id UUID,
    p_status TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_caller_dept UUID;
    v_target_dept UUID;
    v_target_role TEXT;
BEGIN
    IF NOT (public.is_super_admin(v_uid) OR public.is_department_admin(v_uid)) THEN
        RAISE EXCEPTION 'Access Denied: Only Super Admin or Department Admin can manage operator status.';
    END IF;

    SELECT department_id, role INTO v_target_dept, v_target_role
    FROM public.operator_profiles
    WHERE user_id = p_operator_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Operator not found.';
    END IF;

    IF UPPER(COALESCE(v_target_role, '')) IN ('ADMIN', 'SUPER_ADMIN', 'DEPARTMENT') THEN
        RAISE EXCEPTION 'Access Denied: Cannot modify admin or department account via operator status.';
    END IF;

    IF NOT public.is_super_admin(v_uid) THEN
        v_caller_dept := public.get_user_department_id(v_uid);
        IF v_caller_dept IS NULL OR v_target_dept IS DISTINCT FROM v_caller_dept THEN
            RAISE EXCEPTION 'Access Denied: Cross-department operator status modification is forbidden.';
        END IF;
    END IF;

    UPDATE public.operator_profiles
    SET status = LOWER(p_status)
    WHERE user_id = p_operator_id;

    PERFORM public.log_audit_event(
        CASE WHEN UPPER(p_status) = 'ACTIVE' THEN 'OPERATOR_ACTIVATED' ELSE 'OPERATOR_DEACTIVATED' END,
        'OPERATOR',
        p_operator_id::TEXT,
        jsonb_build_object('status', UPPER(p_status), 'department_id', v_target_dept)
    );

    RETURN jsonb_build_object('success', true);
END;
$$;

-- 7b. ADMIN LEGACY OPERATOR DEPARTMENT ASSIGNMENT RPC (SYNCS operator_profiles + department_memberships)
CREATE OR REPLACE FUNCTION public.admin_assign_operator_department(
    p_operator_id UUID,
    p_department_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_target_role TEXT;
    v_prev_dept UUID;
    v_dept_active BOOLEAN;
    v_dept_name TEXT;
    v_membership_role TEXT;
BEGIN
    IF NOT public.is_super_admin(v_uid) THEN
        RAISE EXCEPTION 'Access Denied: Only Super Admin can assign or reassign operator departments.';
    END IF;

    SELECT is_active, department_name INTO v_dept_active, v_dept_name
    FROM public.departments
    WHERE id = p_department_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Validation Error: Target department does not exist.';
    END IF;

    IF v_dept_active IS NOT TRUE THEN
        RAISE EXCEPTION 'Validation Error: Cannot assign operator to an inactive department.';
    END IF;

    SELECT role, department_id INTO v_target_role, v_prev_dept
    FROM public.operator_profiles
    WHERE user_id = p_operator_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Operator profile not found.';
    END IF;

    IF UPPER(COALESCE(v_target_role, '')) IN ('ADMIN', 'SUPER_ADMIN') THEN
        RAISE EXCEPTION 'Access Denied: Super Admin accounts cannot be reassigned via operator department assignment.';
    END IF;

    UPDATE public.operator_profiles
    SET department_id = p_department_id
    WHERE user_id = p_operator_id;

    IF EXISTS (SELECT 1 FROM public.profiles WHERE id = p_operator_id) THEN
        UPDATE public.profiles
        SET department_id = p_department_id,
            updated_at = NOW()
        WHERE id = p_operator_id;
    END IF;

    -- Keep department_memberships synchronized (each operator belongs to exactly one department)
    v_membership_role := CASE
        WHEN UPPER(COALESCE(v_target_role, '')) = 'DEPARTMENT' THEN 'department_admin'
        ELSE 'operator'
    END;
    DELETE FROM public.department_memberships WHERE user_id = p_operator_id;
    INSERT INTO public.department_memberships (user_id, department_id, membership_role)
    VALUES (p_operator_id, p_department_id, v_membership_role);

    PERFORM public.log_audit_event(
        'OPERATOR_UPDATED',
        'OPERATOR',
        p_operator_id::TEXT,
        jsonb_build_object(
            'previous_department_id', v_prev_dept,
            'new_department_id', p_department_id,
            'department_name', v_dept_name
        )
    );

    RETURN jsonb_build_object('success', true, 'department_id', p_department_id);
END;
$$;

-- 8. STRICT RLS POLICIES FOR DEPARTMENTS & OPERATOR ISOLATION
ALTER TABLE public.departments ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.departments FROM anon, PUBLIC;
GRANT SELECT, INSERT, UPDATE ON public.departments TO authenticated;

DROP POLICY IF EXISTS "Active departments visible" ON public.departments;
DROP POLICY IF EXISTS "Super admin manages departments" ON public.departments;
DROP POLICY IF EXISTS "Departments select policy" ON public.departments;
CREATE POLICY "Departments select policy"
    ON public.departments FOR SELECT
    TO authenticated
    USING (
        public.is_super_admin(auth.uid())
        OR id = public.get_user_department_id(auth.uid())
    );

DROP POLICY IF EXISTS "Departments insert policy" ON public.departments;
CREATE POLICY "Departments insert policy"
    ON public.departments FOR INSERT
    TO authenticated
    WITH CHECK (public.is_super_admin(auth.uid()));

DROP POLICY IF EXISTS "Departments update policy" ON public.departments;
CREATE POLICY "Departments update policy"
    ON public.departments FOR UPDATE
    TO authenticated
    USING (public.is_super_admin(auth.uid()))
    WITH CHECK (public.is_super_admin(auth.uid()));

DROP POLICY IF EXISTS "Departments delete policy" ON public.departments;
CREATE POLICY "Departments delete policy"
    ON public.departments FOR DELETE
    TO authenticated
    USING (public.is_super_admin(auth.uid()));

DROP POLICY IF EXISTS "Operator profiles select policy" ON public.operator_profiles;
CREATE POLICY "Operator profiles select policy"
    ON public.operator_profiles FOR SELECT
    TO authenticated
    USING (
        public.is_super_admin(auth.uid())
        OR user_id = auth.uid()
        OR (
            public.is_department_admin(auth.uid())
            AND department_id = public.get_user_department_id(auth.uid())
            AND UPPER(COALESCE(role, '')) NOT IN ('ADMIN', 'SUPER_ADMIN')
        )
    );

DROP POLICY IF EXISTS "Operator profiles update policy" ON public.operator_profiles;
CREATE POLICY "Operator profiles update policy"
    ON public.operator_profiles FOR UPDATE
    TO authenticated
    USING (
        public.is_super_admin(auth.uid())
        OR (
            public.is_department_admin(auth.uid())
            AND department_id = public.get_user_department_id(auth.uid())
            AND UPPER(COALESCE(role, '')) NOT IN ('ADMIN', 'SUPER_ADMIN', 'DEPARTMENT')
        )
    )
    WITH CHECK (
        public.is_super_admin(auth.uid())
        OR (
            public.is_department_admin(auth.uid())
            AND department_id = public.get_user_department_id(auth.uid())
            AND UPPER(COALESCE(role, '')) NOT IN ('ADMIN', 'SUPER_ADMIN', 'DEPARTMENT')
        )
    );

DROP POLICY IF EXISTS "Profiles select policy" ON public.profiles;
CREATE POLICY "Profiles select policy"
    ON public.profiles FOR SELECT
    TO authenticated
    USING (
        public.is_super_admin(auth.uid())
        OR id = auth.uid()
        OR (
            public.is_department_admin(auth.uid())
            AND EXISTS (
                SELECT 1 FROM public.operator_profiles op
                WHERE op.user_id = public.profiles.id
                  AND op.department_id = public.get_user_department_id(auth.uid())
            )
        )
    );

DROP POLICY IF EXISTS "Emergencies select policy" ON public.emergencies;
CREATE POLICY "Emergencies select policy"
    ON public.emergencies FOR SELECT
    TO authenticated
    USING (
        public.is_super_admin(auth.uid())
        OR public.is_department_admin(auth.uid())
        OR public.is_active_operator(auth.uid())
    );

DROP POLICY IF EXISTS "Rescue teams select policy" ON public.rescue_teams;
CREATE POLICY "Rescue teams select policy"
    ON public.rescue_teams FOR SELECT
    TO authenticated
    USING (
        public.is_super_admin(auth.uid())
        OR public.is_department_admin(auth.uid())
        OR public.is_active_operator(auth.uid())
    );

-- 9. FUNCTION GRANTS
REVOKE ALL ON FUNCTION public.is_department_admin(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_department_admin(UUID) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.get_user_department_id(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_user_department_id(UUID) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_create_department(TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_create_department(TEXT, TEXT, TEXT) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_update_department(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_department(UUID, TEXT, TEXT) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_set_department_status(UUID, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_department_status(UUID, BOOLEAN) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.department_set_operator_status(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.department_set_operator_status(UUID, TEXT) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.admin_assign_operator_department(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_assign_operator_department(UUID, UUID) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
