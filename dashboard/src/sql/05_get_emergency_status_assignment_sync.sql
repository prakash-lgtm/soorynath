-- SORYNTH – Extend get_emergency_status(p_emergency_code) with safe assignment fields
-- Preserves all existing response fields, SECURITY DEFINER, grants, and ACKNOWLEDGED behavior.
-- Does not expose phone numbers, emails, or credentials.
-- Does not modify RLS policies or department_assign_operator.

BEGIN;

CREATE OR REPLACE FUNCTION public.get_emergency_status(p_emergency_code character varying)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
    v_record RECORD;
BEGIN
    SELECT
        e.id,
        e.emergency_code,
        e.emergency_type,
        e.status,
        e.latitude,
        e.longitude,
        e.accuracy_meters,
        e.communication_method,
        e.created_at,
        e.updated_at,
        e.acknowledged_at,
        e.resolved_at,
        e.assignment_state,
        e.assigned_at,
        NULLIF(trim(op.full_name), '') AS assigned_operator_name,
        COALESCE(NULLIF(trim(rt.team_name), ''), NULLIF(trim(op.full_name), '')) AS assigned_team,
        NULLIF(trim(d.department_name), '') AS assigned_department
    INTO v_record
    FROM public.emergencies e
    LEFT JOIN public.operator_profiles op
        ON op.user_id = e.assigned_operator_id
    LEFT JOIN public.rescue_teams rt
        ON rt.id = e.assigned_team_id
    LEFT JOIN LATERAL (
        SELECT eda.department_id
        FROM public.emergency_department_assignments eda
        WHERE eda.emergency_id = e.id
        ORDER BY eda.assigned_at DESC, eda.id DESC
        LIMIT 1
    ) latest_eda ON TRUE
    LEFT JOIN public.departments d
        ON d.id = COALESCE(latest_eda.department_id, op.department_id, rt.department_id)
    WHERE e.emergency_code = p_emergency_code;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('found', false);
    END IF;

    RETURN jsonb_build_object(
        'found', true,
        'emergency_id', v_record.id,
        'emergency_code', v_record.emergency_code,
        'emergency_type', v_record.emergency_type,
        'status', v_record.status,
        'latitude', v_record.latitude,
        'longitude', v_record.longitude,
        'accuracy_meters', v_record.accuracy_meters,
        'communication_method', v_record.communication_method,
        'created_at', v_record.created_at,
        'updated_at', v_record.updated_at,
        'acknowledged_at', v_record.acknowledged_at,
        'resolved_at', v_record.resolved_at,
        'assigned_team', v_record.assigned_team,
        'assigned_operator_name', v_record.assigned_operator_name,
        'assigned_department', v_record.assigned_department,
        'assignment_state', v_record.assignment_state,
        'assigned_at', v_record.assigned_at
    );
END;
$$;

ALTER FUNCTION public.get_emergency_status(character varying) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.get_emergency_status(character varying) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_emergency_status(character varying) TO anon, authenticated;

COMMIT;
