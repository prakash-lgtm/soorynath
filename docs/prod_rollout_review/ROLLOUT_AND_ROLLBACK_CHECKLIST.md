# SORYNTH — Production Security Rollout & Rollback Checklist (Review Only)

**Target Project:** `pmkwudzlyvaegwmugmoy` (`sorynth`, `ap-south-1`)  
**Backup Verified:** `C:\Users\user\Desktop\sorynth_prod_backup_20261226_163109` (`01_roles.sql`, `02_schema.sql`, `03_data.sql`)

---

## 1. Preflight Queries (Read-Only)

Run before any write operation to confirm current state matches the audit:

```sql
SELECT id, department_code, department_name, is_active
FROM public.departments
ORDER BY department_code;

SELECT op.user_id, op.role, op.availability_status, d.department_code
FROM public.operator_profiles op
LEFT JOIN public.departments d ON d.id = op.department_id
ORDER BY op.role;

SELECT proname, prosecdef, proconfig,
       has_function_privilege('anon', oid, 'EXECUTE') AS anon_exec,
       has_function_privilege('authenticated', oid, 'EXECUTE') AS auth_exec,
       has_function_privilege('service_role', oid, 'EXECUTE') AS sr_exec
FROM pg_proc
WHERE pronamespace = 'public'::regnamespace
  AND proname IN ('sync_operator_leave_availability', 'is_operator_available_for_dashboard', 'trg_sync_leave_availability_fn');
```

---

## 2. Exact SQL Execution Order (`psql -v ON_ERROR_STOP=1`)

> **Important:** Do **not** pass `-1` (`--single-transaction`) to `psql` because `03_smart_auto_dispatch_setup.sql` and `04_leave_rls_and_dept_isolation.sql` already contain their own `BEGIN; ... COMMIT;` blocks (and `03` has a trailing conditional `pg_cron` `DO $$` block after `COMMIT;`).

```powershell
# psql prompts interactively for the production DB password without storing it in shell history
$PGHOST = "db.pmkwudzlyvaegwmugmoy.supabase.co"
psql -h $PGHOST -p 5432 -U postgres -d postgres -v ON_ERROR_STOP=1 -f "docs\prod_rollout_review\01_consolidate_legacy_departments.sql"
psql -h $PGHOST -p 5432 -U postgres -d postgres -v ON_ERROR_STOP=1 -f "docs\prod_rollout_review\02_harden_rpc_permissions.sql"
psql -h $PGHOST -p 5432 -U postgres -d postgres -v ON_ERROR_STOP=1 -f "dashboard\src\sql\03_smart_auto_dispatch_setup.sql"
psql -h $PGHOST -p 5432 -U postgres -d postgres -v ON_ERROR_STOP=1 -f "dashboard\src\sql\04_leave_rls_and_dept_isolation.sql"
```

*(Note: `pg_cron` is intentionally left disabled unless you choose to enable it in Supabase Dashboard → Database → Extensions prior to `03`.)*

---

## 3. Post-Migration Validation Queries (Read-Only)

```sql
-- 1. Verify only 5 canonical departments are active
SELECT id, department_code, department_name, is_active
FROM public.departments
ORDER BY is_active DESC, department_code;

-- 2. Verify all operators now point to canonical departments
SELECT op.user_id, op.role, op.availability_status, d.department_code
FROM public.operator_profiles op
LEFT JOIN public.departments d ON d.id = op.department_id
ORDER BY op.role;

-- 3. Verify RPC privileges & search_path
SELECT proname, prosecdef, proconfig,
       has_function_privilege('PUBLIC', oid, 'EXECUTE') AS pub_exec,
       has_function_privilege('anon', oid, 'EXECUTE') AS anon_exec,
       has_function_privilege('authenticated', oid, 'EXECUTE') AS auth_exec,
       has_function_privilege('service_role', oid, 'EXECUTE') AS sr_exec
FROM pg_proc
WHERE pronamespace = 'public'::regnamespace
  AND proname IN ('sync_operator_leave_availability', 'is_operator_available_for_dashboard');

-- 4. Verify 03 & 04 objects and strict RLS policies
SELECT to_regclass('public.emergency_assignment_history') AS dispatch_history_tbl;
SELECT policyname, cmd, qual
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN ('emergencies', 'emergency_updates')
ORDER BY tablename, policyname;
```

---

## 4. Targeted Rollback Plan (No Full Backup Restore Needed)

All changes in Steps 1–4 are **targeted and reversible** without restoring the entire database:

1. **Rollback Step 1 (Department Consolidation)**:
   - Re-activate the 4 legacy rows (`UPDATE public.departments SET is_active = true WHERE id IN (...)`) and repoint `a9519ea9-...` back to `MED` (`a97f06c7-...`) and `bee60ca4-...` (+ its leave request) back to `POL` (`a03f1164-...`).
2. **Rollback Step 2 (RPC Permissions)**:
   - `GRANT EXECUTE ON FUNCTION public.sync_operator_leave_availability(uuid) TO authenticated;`
   - `GRANT EXECUTE ON FUNCTION public.is_operator_available_for_dashboard(uuid) TO anon;`
3. **Rollback Step 4 (`04_leave_rls_and_dept_isolation.sql`)**:
   - Re-create the previous `"Emergencies select policy"`, `"Emergencies update policy"`, and `"Emergency updates select policy"` from `02_schema.sql` in the verified backup (`C:\Users\user\Desktop\sorynth_prod_backup_20261226_163109\02_schema.sql`).
4. **Rollback Step 3 (`03_smart_auto_dispatch_setup.sql`)**:
   - `DROP TRIGGER IF EXISTS trg_record_initial_sos_dispatch ON public.emergencies;`
   - `DROP TRIGGER IF EXISTS trg_reassign_on_operator_unavailable ON public.operator_profiles;`
   - Drop `03` RPCs (`auto_assign_emergency`, `department_assign_operator`, `operator_heartbeat`, `operator_reject_sos`, `process_emergency_dispatch_timeouts`) if needed; additive columns (`last_seen_at`, `max_concurrent_emergencies`, `assignment_state`) and `emergency_assignment_history` are harmless if left in place.
5. **When full backup restore is required**: Only in the event of unintended manual data deletion or catastrophic corruption outside these scripts.

---

## 5. Edge Function (`create-operator`) Deployment Checklist

1. **Verify Production Secrets** (in Supabase Dashboard → Edge Functions → Secrets, never printed in logs):
   - `SUPABASE_URL` (`https://pmkwudzlyvaegwmugmoy.supabase.co`)
   - `SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY`
2. **Deploy Command (when approved)**:
   ```powershell
   npx supabase functions deploy create-operator --project-ref pmkwudzlyvaegwmugmoy
   ```
3. **Post-Deployment Verification**:
   - Confirm `npx supabase functions list --project-ref pmkwudzlyvaegwmugmoy` shows updated version > `3` and `ACTIVE`.
   - Test `ADMIN` creating/toggling a test operator and immediately deleting it (verify `OPERATOR_DELETED` row in `audit_logs`).
   - Test `DEPARTMENT` attempting cross-department creation/toggle → returns `403`.
   - Test attempting to delete protected Super Admin (`b2ab7209-5bc9-4e21-91ea-d02f92ae40aa`) → returns `403`.

---

## 6. Risks & Unresolved Questions

- **Legacy Department Cleanup**: Script `01_consolidate_legacy_departments.sql` soft-deactivates (`is_active = false`) `CG`, `DIS`, `MED`, `POL` instead of `DELETE` so audit/historical references stay safe; confirm whether you want to keep them inactive or `DELETE` them later.
- **`sos-photos` Storage Bucket**: Still `public: true` in production; left untouched since the app does not currently upload photos.
- **Dashboard & Mobile Production Env**: After DB/Edge Function rollout, ensure Cloudflare/Vite production env uses `https://pmkwudzlyvaegwmugmoy.supabase.co` and release Android builds use production `--dart-define` values.
