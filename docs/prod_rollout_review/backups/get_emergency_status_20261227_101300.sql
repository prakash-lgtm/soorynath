-- Timestamped backup of production public.get_emergency_status(character varying)
-- Captured before assignment-sync extension on 2026-12-27 10:13:00+05:30
-- Source: C:\Users\user\Desktop\sorynth_prod_backup_20261226_163109\02_schema.sql

CREATE OR REPLACE FUNCTION "public"."get_emergency_status"("p_emergency_code" character varying) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'pg_temp'
    AS $$
DECLARE
    v_record emergencies%ROWTYPE;
BEGIN
    SELECT * INTO v_record FROM public.emergencies WHERE emergency_code = p_emergency_code;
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
        'resolved_at', v_record.resolved_at
    );
END;
$$;

ALTER FUNCTION "public"."get_emergency_status"("p_emergency_code" character varying) OWNER TO "postgres";
GRANT ALL ON FUNCTION "public"."get_emergency_status"("p_emergency_code" character varying) TO "anon";
GRANT ALL ON FUNCTION "public"."get_emergency_status"("p_emergency_code" character varying) TO "authenticated";
