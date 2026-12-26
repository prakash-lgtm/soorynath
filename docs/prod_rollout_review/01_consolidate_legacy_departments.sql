-- ============================================================================
-- SORYNTH PRODUCTION ROLLOUT (PROPOSED - DO NOT EXECUTE WITHOUT APPROVAL)
-- Script 1: Consolidate Legacy Departments into Canonical Departments
--
-- Target Mappings:
--   MED (a97f06c7-5151-40d7-9f48-f61c2955f766) -> HEALTH (5580b3b7-95cd-4a72-b695-d6eadee3a231)
--   POL (a03f1164-f9b3-474e-8752-d002c984e306) -> POLICE (af9f1055-575f-4090-a024-a041c98897aa)
--   CG  (187d3cd2-134b-4ea2-ac61-0ffd376daa96) -> COASTAL (57c9c068-3aac-45cd-af4a-ebca889f1752)
--   DIS (e66f1290-aa6e-43a7-be98-5884b9c36d21) -> DISASTER_MANAGEMENT (5313a863-5535-489d-88cd-21b56e77a576)
--
-- Verified FK tables referencing public.departments(id):
--   1. public.operator_profiles.department_id (ON DELETE SET NULL)
--   2. public.department_memberships.department_id (ON DELETE CASCADE, UNIQUE(user_id, department_id))
--   3. public.operator_leave_requests.department_id (ON DELETE RESTRICT)
--   4. public.operator_leave_audit_logs.department_id (ON DELETE SET NULL)
--   5. public.emergency_department_assignments.department_id (ON DELETE CASCADE, UNIQUE(emergency_id, department_id))
--   6. public.rescue_teams.department_id (NO ACTION)
--   7. public.profiles.department_id (ON DELETE SET NULL)
-- ============================================================================

BEGIN;

SET LOCAL lock_timeout = '5s';

DO $$
DECLARE
    c_cg_id        CONSTANT uuid := '187d3cd2-134b-4ea2-ac61-0ffd376daa96';
    c_coastal_id   CONSTANT uuid := '57c9c068-3aac-45cd-af4a-ebca889f1752';
    c_dis_id       CONSTANT uuid := 'e66f1290-aa6e-43a7-be98-5884b9c36d21';
    c_dm_id        CONSTANT uuid := '5313a863-5535-489d-88cd-21b56e77a576';
    c_med_id       CONSTANT uuid := 'a97f06c7-5151-40d7-9f48-f61c2955f766';
    c_health_id    CONSTANT uuid := '5580b3b7-95cd-4a72-b695-d6eadee3a231';
    c_pol_id       CONSTANT uuid := 'a03f1164-f9b3-474e-8752-d002c984e306';
    c_police_id    CONSTANT uuid := 'af9f1055-575f-4090-a024-a041c98897aa';

    v_dept_cnt     integer;
    v_head_cnt     integer;
    v_dup_dm       integer;
    v_dup_eda      integer;
    v_rem_refs     integer;
BEGIN
    -- 1. Precondition: Verify all 8 expected department UUIDs exist with expected codes
    SELECT count(*) INTO v_dept_cnt
    FROM public.departments
    WHERE (id = c_cg_id      AND department_code = 'CG')
       OR (id = c_coastal_id AND department_code = 'COASTAL')
       OR (id = c_dis_id     AND department_code = 'DIS')
       OR (id = c_dm_id      AND department_code = 'DISASTER_MANAGEMENT')
       OR (id = c_med_id     AND department_code = 'MED')
       OR (id = c_health_id  AND department_code = 'HEALTH')
       OR (id = c_pol_id     AND department_code = 'POL')
       OR (id = c_police_id  AND department_code = 'POLICE');

    IF v_dept_cnt <> 8 THEN
        RAISE EXCEPTION 'Precondition failed: Expected 8 matching legacy/canonical department rows, found %.', v_dept_cnt;
    END IF;

    -- 2. Precondition: Ensure legacy departments do not have head_user_id set
    SELECT count(*) INTO v_head_cnt
    FROM public.departments
    WHERE id IN (c_cg_id, c_dis_id, c_med_id, c_pol_id)
      AND head_user_id IS NOT NULL;

    IF v_head_cnt > 0 THEN
        RAISE EXCEPTION 'Precondition failed: % legacy department(s) have head_user_id assigned.', v_head_cnt;
    END IF;

    -- 3. Precondition: Check for potential UNIQUE(user_id, department_id) collisions in department_memberships
    SELECT count(*) INTO v_dup_dm
    FROM public.department_memberships legacy_dm
    JOIN public.department_memberships canon_dm
      ON canon_dm.user_id = legacy_dm.user_id
    WHERE (legacy_dm.department_id = c_med_id AND canon_dm.department_id = c_health_id)
       OR (legacy_dm.department_id = c_pol_id AND canon_dm.department_id = c_police_id)
       OR (legacy_dm.department_id = c_cg_id  AND canon_dm.department_id = c_coastal_id)
       OR (legacy_dm.department_id = c_dis_id AND canon_dm.department_id = c_dm_id);

    IF v_dup_dm > 0 THEN
        RAISE EXCEPTION 'Precondition failed: % duplicate department_memberships collision(s) detected.', v_dup_dm;
    END IF;

    -- 4. Precondition: Check for potential UNIQUE(emergency_id, department_id) collisions in emergency_department_assignments
    SELECT count(*) INTO v_dup_eda
    FROM public.emergency_department_assignments legacy_eda
    JOIN public.emergency_department_assignments canon_eda
      ON canon_eda.emergency_id = legacy_eda.emergency_id
    WHERE (legacy_eda.department_id = c_med_id AND canon_eda.department_id = c_health_id)
       OR (legacy_eda.department_id = c_pol_id AND canon_eda.department_id = c_police_id)
       OR (legacy_eda.department_id = c_cg_id  AND canon_eda.department_id = c_coastal_id)
       OR (legacy_eda.department_id = c_dis_id AND canon_eda.department_id = c_dm_id);

    IF v_dup_eda > 0 THEN
        RAISE EXCEPTION 'Precondition failed: % duplicate emergency_department_assignments collision(s) detected.', v_dup_eda;
    END IF;

    -- 5. Repoint MED -> HEALTH and POL -> POLICE (and CG -> COASTAL, DIS -> DISASTER_MANAGEMENT if any)
    UPDATE public.operator_profiles
    SET department_id = CASE department_id
        WHEN c_med_id THEN c_health_id
        WHEN c_pol_id THEN c_police_id
        WHEN c_cg_id  THEN c_coastal_id
        WHEN c_dis_id THEN c_dm_id
    END
    WHERE department_id IN (c_med_id, c_pol_id, c_cg_id, c_dis_id);

    UPDATE public.department_memberships
    SET department_id = CASE department_id
        WHEN c_med_id THEN c_health_id
        WHEN c_pol_id THEN c_police_id
        WHEN c_cg_id  THEN c_coastal_id
        WHEN c_dis_id THEN c_dm_id
    END
    WHERE department_id IN (c_med_id, c_pol_id, c_cg_id, c_dis_id);

    UPDATE public.operator_leave_requests
    SET department_id = CASE department_id
        WHEN c_med_id THEN c_health_id
        WHEN c_pol_id THEN c_police_id
        WHEN c_cg_id  THEN c_coastal_id
        WHEN c_dis_id THEN c_dm_id
    END
    WHERE department_id IN (c_med_id, c_pol_id, c_cg_id, c_dis_id);

    UPDATE public.operator_leave_audit_logs
    SET department_id = CASE department_id
        WHEN c_med_id THEN c_health_id
        WHEN c_pol_id THEN c_police_id
        WHEN c_cg_id  THEN c_coastal_id
        WHEN c_dis_id THEN c_dm_id
    END
    WHERE department_id IN (c_med_id, c_pol_id, c_cg_id, c_dis_id);

    UPDATE public.emergency_department_assignments
    SET department_id = CASE department_id
        WHEN c_med_id THEN c_health_id
        WHEN c_pol_id THEN c_police_id
        WHEN c_cg_id  THEN c_coastal_id
        WHEN c_dis_id THEN c_dm_id
    END
    WHERE department_id IN (c_med_id, c_pol_id, c_cg_id, c_dis_id);

    UPDATE public.rescue_teams
    SET department_id = CASE department_id
        WHEN c_med_id THEN c_health_id
        WHEN c_pol_id THEN c_police_id
        WHEN c_cg_id  THEN c_coastal_id
        WHEN c_dis_id THEN c_dm_id
    END
    WHERE department_id IN (c_med_id, c_pol_id, c_cg_id, c_dis_id);

    UPDATE public.profiles
    SET department_id = CASE department_id
        WHEN c_med_id THEN c_health_id
        WHEN c_pol_id THEN c_police_id
        WHEN c_cg_id  THEN c_coastal_id
        WHEN c_dis_id THEN c_dm_id
    END
    WHERE department_id IN (c_med_id, c_pol_id, c_cg_id, c_dis_id);

    -- 6. Post-update assertion: verify zero remaining FK references to legacy UUIDs
    SELECT
        (SELECT count(*) FROM public.operator_profiles WHERE department_id IN (c_cg_id, c_dis_id, c_med_id, c_pol_id))
      + (SELECT count(*) FROM public.department_memberships WHERE department_id IN (c_cg_id, c_dis_id, c_med_id, c_pol_id))
      + (SELECT count(*) FROM public.operator_leave_requests WHERE department_id IN (c_cg_id, c_dis_id, c_med_id, c_pol_id))
      + (SELECT count(*) FROM public.operator_leave_audit_logs WHERE department_id IN (c_cg_id, c_dis_id, c_med_id, c_pol_id))
      + (SELECT count(*) FROM public.emergency_department_assignments WHERE department_id IN (c_cg_id, c_dis_id, c_med_id, c_pol_id))
      + (SELECT count(*) FROM public.rescue_teams WHERE department_id IN (c_cg_id, c_dis_id, c_med_id, c_pol_id))
      + (SELECT count(*) FROM public.profiles WHERE department_id IN (c_cg_id, c_dis_id, c_med_id, c_pol_id))
    INTO v_rem_refs;

    IF v_rem_refs <> 0 THEN
        RAISE EXCEPTION 'Post-update check failed: % reference(s) still point to legacy departments.', v_rem_refs;
    END IF;

    -- 7. Deactivate (non-destructive) the 4 legacy department rows
    UPDATE public.departments
    SET is_active = false,
        updated_at = pg_catalog.now()
    WHERE id IN (c_cg_id, c_dis_id, c_med_id, c_pol_id);
END $$;

COMMIT;
