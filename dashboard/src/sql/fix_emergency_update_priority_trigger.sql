-- Patch for PostgreSQL error 42703: record "new" has no field "priority"
-- Fixes Rescue Team Assignment and Emergency Status Updates for Operators on public.emergencies
CREATE OR REPLACE FUNCTION public.prevent_operator_emergency_tampering()
RETURNS TRIGGER 
LANGUAGE plpgsql 
SECURITY DEFINER 
SET search_path = ''
AS $$
BEGIN
    IF public.is_super_admin(auth.uid()) THEN
        RETURN NEW;
    END IF;

    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Access Denied: Unauthenticated users cannot update emergencies.';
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
$$;
