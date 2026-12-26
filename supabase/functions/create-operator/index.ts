// SORYNTH - Supabase Edge Function: create-operator
// Supports Super Admin (global + department login provisioning) and
// Department Admin (strictly scoped to caller's own department_id).

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const PROTECTED_SUPER_ADMIN_UUID = 'b2ab7209-5bc9-4e21-91ea-d02f92ae40aa';
const PROTECTED_SUPER_ADMIN_EMAIL = 'admin@sorynth.org';

function isProtectedSuperAdminTarget(
  targetUserId: string,
  targetOp?: { role?: string | null; email?: string | null } | null
): boolean {
  const roleUpper = String(targetOp?.role || '').trim().toUpperCase();
  const emailLower = String(targetOp?.email || '').trim().toLowerCase();
  return (
    targetUserId === PROTECTED_SUPER_ADMIN_UUID ||
    roleUpper === 'ADMIN' ||
    roleUpper === 'SUPER_ADMIN' ||
    emailLower === PROTECTED_SUPER_ADMIN_EMAIL
  );
}

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';

    if (!supabaseUrl || !serviceRoleKey) {
      return jsonResponse({ success: false, error: 'Missing Supabase server configuration.' }, 500);
    }

    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return jsonResponse({ success: false, error: 'Unauthorized: Missing Authorization header.' }, 401);
    }

    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const adminClient = createClient(supabaseUrl, serviceRoleKey);

    const { data: { user: caller }, error: userErr } = await userClient.auth.getUser();
    if (userErr || !caller) {
      return jsonResponse({ success: false, error: 'Unauthorized: Invalid or expired session.' }, 401);
    }

    // Verify caller role & department_id from public.operator_profiles
    const { data: callerOp } = await adminClient
      .from('operator_profiles')
      .select('user_id, role, status, department_id')
      .eq('user_id', caller.id)
      .maybeSingle();

    const callerRoleUpper = String(callerOp?.role || '').trim().toUpperCase();
    const callerStatusLower = String(callerOp?.status || '').trim().toLowerCase();
    const callerIsActive = Boolean(callerOp) && callerStatusLower === 'active';

    const isSuperAdmin =
      callerIsActive &&
      (
        caller.id === PROTECTED_SUPER_ADMIN_UUID ||
        caller.email?.toLowerCase() === PROTECTED_SUPER_ADMIN_EMAIL ||
        callerRoleUpper === 'ADMIN' ||
        callerRoleUpper === 'SUPER_ADMIN'
      );

    const isDepartmentAdmin =
      !isSuperAdmin &&
      callerIsActive &&
      callerRoleUpper === 'DEPARTMENT' &&
      Boolean(callerOp?.department_id);

    if (!isSuperAdmin && !isDepartmentAdmin) {
      return jsonResponse(
        { success: false, error: 'Access Denied: Only Super Administrators or active Department Admins can manage accounts.' },
        403
      );
    }

    const payload = await req.json();
    const action = String(payload?.action || 'create').toLowerCase();

    // -------------------------------------------------------------------------
    // ACTION: toggle_status
    // -------------------------------------------------------------------------
    if (action === 'toggle_status') {
      const targetUserId = String(payload?.user_id || '');
      const status = String(payload?.status || 'ACTIVE').toUpperCase();
      if (!targetUserId) {
        return jsonResponse({ success: false, error: 'Missing target user_id.' }, 400);
      }

      const { data: targetOp } = await adminClient
        .from('operator_profiles')
        .select('user_id, role, email, department_id')
        .eq('user_id', targetUserId)
        .maybeSingle();

      if (!targetOp) {
        return jsonResponse({ success: false, error: 'Target operator not found.' }, 404);
      }

      const targetRoleUpper = String(targetOp.role || '').trim().toUpperCase();
      if (isProtectedSuperAdminTarget(targetUserId, targetOp)) {
        return jsonResponse({ success: false, error: 'Cannot modify Super Admin status.' }, 403);
      }

      if (isDepartmentAdmin) {
        if (targetRoleUpper === 'DEPARTMENT' || targetOp.department_id !== callerOp?.department_id) {
          return jsonResponse({ success: false, error: 'Access Denied: Cross-department status update is forbidden.' }, 403);
        }
      }

      const { error: updErr } = await adminClient
        .from('operator_profiles')
        .update({ status: status.toLowerCase() })
        .eq('user_id', targetUserId);

      if (updErr) {
        return jsonResponse({ success: false, error: updErr.message }, 500);
      }

      return jsonResponse({ success: true });
    }

    // -------------------------------------------------------------------------
    // ACTION: reset_password
    // -------------------------------------------------------------------------
    if (action === 'reset_password') {
      const targetUserId = String(payload?.user_id || '');
      const newPassword = String(payload?.new_password || '');
      if (!targetUserId || newPassword.length < 8) {
        return jsonResponse({ success: false, error: 'Valid user_id and password (>= 8 chars) required.' }, 400);
      }

      const { data: targetOp } = await adminClient
        .from('operator_profiles')
        .select('user_id, role, email, department_id')
        .eq('user_id', targetUserId)
        .maybeSingle();

      if (!targetOp) {
        return jsonResponse({ success: false, error: 'Target operator not found.' }, 404);
      }

      const targetRoleUpper = String(targetOp.role || '').trim().toUpperCase();
      if (isProtectedSuperAdminTarget(targetUserId, targetOp)) {
        return jsonResponse({ success: false, error: 'Cannot reset Super Admin password via operator management.' }, 403);
      }

      if (isDepartmentAdmin) {
        if (targetRoleUpper === 'DEPARTMENT' || targetOp.department_id !== callerOp?.department_id) {
          return jsonResponse({ success: false, error: 'Access Denied: Cross-department password reset is forbidden.' }, 403);
        }
      }

      const { error: pwErr } = await adminClient.auth.admin.updateUserById(targetUserId, {
        password: newPassword,
        user_metadata: { must_change_password: true },
      });

      if (pwErr) {
        return jsonResponse({ success: false, error: pwErr.message }, 500);
      }

      return jsonResponse({ success: true });
    }

    // -------------------------------------------------------------------------
    // ACTION: delete_operator (Super Admin only)
    // -------------------------------------------------------------------------
    if (action === 'delete_operator') {
      if (!isSuperAdmin) {
        return jsonResponse({ success: false, error: 'Access Denied: Only Super Admin can delete accounts.' }, 403);
      }

      const targetUserId = String(payload?.user_id || '');
      if (!targetUserId || targetUserId === caller.id) {
        return jsonResponse({ success: false, error: 'Invalid target user_id or self-deletion attempted.' }, 400);
      }

      if (targetUserId === PROTECTED_SUPER_ADMIN_UUID) {
        return jsonResponse(
          { success: false, error: 'Access Denied: Protected Super Administrator accounts cannot be deleted.' },
          403
        );
      }

      const { data: targetOp } = await adminClient
        .from('operator_profiles')
        .select('user_id, role, email')
        .eq('user_id', targetUserId)
        .maybeSingle();

      if (!targetOp) {
        return jsonResponse({ success: false, error: 'Target operator profile not found.' }, 404);
      }

      if (isProtectedSuperAdminTarget(targetUserId, targetOp)) {
        return jsonResponse(
          { success: false, error: 'Access Denied: Protected Super Administrator accounts cannot be deleted.' },
          403
        );
      }

      // Preserve operational history by nullifying user references before deletion
      await adminClient.from('emergency_updates').update({ updated_by_user_id: null }).eq('updated_by_user_id', targetUserId);
      await adminClient.from('emergencies').update({ user_id: null }).eq('user_id', targetUserId);

      // Record immutable audit log
      await adminClient.rpc('log_audit_event', {
        p_action: 'OPERATOR_DELETED',
        p_entity_type: 'OPERATOR',
        p_entity_id: targetUserId,
        p_details: {
          deleted_by_admin: caller.id,
          deleted_operator_id: targetUserId,
          deleted_email: targetOp.email,
        },
        p_actor_id: caller.id,
      });

      await adminClient.from('operator_profiles').delete().eq('user_id', targetUserId);
      const { error: delErr } = await adminClient.auth.admin.deleteUser(targetUserId);
      if (delErr) {
        return jsonResponse({ success: false, error: delErr.message }, 500);
      }

      return jsonResponse({ success: true });
    }

    // -------------------------------------------------------------------------
    // ACTION: create (Operator or Department account)
    // -------------------------------------------------------------------------
    const email = String(payload?.email || '').trim().toLowerCase();
    const fullName = String(payload?.full_name || '').trim();
    const password = String(payload?.initial_password || '');
    const requestedSystemRole = String(payload?.system_role || 'RESCUE_OPERATOR').toUpperCase();
    const requestedDeptId = payload?.department_id ? String(payload.department_id) : null;
    const employeeId = payload?.employee_id ? String(payload.employee_id).trim() : null;
    const rescueRole = String(payload?.rescue_role || 'DISPATCHER').toUpperCase();

    if (!email || !fullName || password.length < 8) {
      return jsonResponse({ success: false, error: 'Email, full name, and password (>= 8 chars) are required.' }, 400);
    }

    // Enforce department ownership & role bounds
    let finalRole = 'RESCUE_OPERATOR';
    let finalDepartmentId = requestedDeptId;

    if (isDepartmentAdmin) {
      if (requestedSystemRole !== 'RESCUE_OPERATOR') {
        return jsonResponse({ success: false, error: 'Access Denied: Department Admins can only create Rescue Operators.' }, 403);
      }
      if (requestedDeptId && requestedDeptId !== callerOp?.department_id) {
        return jsonResponse({ success: false, error: 'Access Denied: Cannot create operators in another department.' }, 403);
      }
      finalDepartmentId = callerOp?.department_id as string;
    } else if (isSuperAdmin) {
      if (requestedSystemRole === 'DEPARTMENT') {
        finalRole = 'DEPARTMENT';
      } else {
        finalRole = 'RESCUE_OPERATOR';
      }
      if (!finalDepartmentId) {
        return jsonResponse({ success: false, error: 'Department selection is required.' }, 400);
      }
    }

    // Verify department exists & is active
    const { data: deptRow, error: deptErr } = await adminClient
      .from('departments')
      .select('id, department_code, department_name, is_active')
      .eq('id', finalDepartmentId)
      .maybeSingle();

    if (deptErr || !deptRow || !deptRow.is_active) {
      return jsonResponse({ success: false, error: 'Selected department is invalid or inactive.' }, 400);
    }

    // Generate employee_id if omitted
    let assignedEmployeeId = employeeId;
    if (!assignedEmployeeId) {
      if (finalRole === 'DEPARTMENT') {
        assignedEmployeeId = `DEPT-${deptRow.department_code}`;
      } else {
        const { data: genId } = await adminClient.rpc('generate_employee_id');
        assignedEmployeeId = (genId as string) || `RES-${Date.now().toString().slice(-4)}`;
      }
    }

    // Create auth user
    const { data: createdAuth, error: authErr } = await adminClient.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: {
        full_name: fullName,
        must_change_password: payload?.must_change_password ?? true,
        role: finalRole,
        department_id: finalDepartmentId,
      },
    });

    if (authErr || !createdAuth?.user) {
      return jsonResponse({ success: false, error: authErr?.message || 'Failed to create auth user.' }, 400);
    }

    const newUserId = createdAuth.user.id;

    // Insert into operator_profiles (rollback auth user on failure)
    const { error: opInsertErr } = await adminClient.from('operator_profiles').insert({
      user_id: newUserId,
      employee_id: assignedEmployeeId,
      full_name: fullName,
      email,
      role: finalRole,
      status: 'active',
      department_id: finalDepartmentId,
      availability_status: 'AVAILABLE',
    });

    if (opInsertErr) {
      await adminClient.auth.admin.deleteUser(newUserId);
      return jsonResponse(
        { success: false, error: `Failed to create operator profile: ${opInsertErr.message}. Auth account rolled back.` },
        500
      );
    }

    // Upsert supplementary profiles row
    await adminClient.from('profiles').upsert({
      id: newUserId,
      full_name: fullName,
      email,
      rescue_role: finalRole === 'DEPARTMENT' ? null : rescueRole,
      department_id: finalDepartmentId,
    });

    // Keep department_memberships synchronized (each user belongs to one department)
    await adminClient.from('department_memberships').upsert(
      {
        user_id: newUserId,
        department_id: finalDepartmentId,
        membership_role: finalRole === 'DEPARTMENT' ? 'department_admin' : 'operator',
      },
      { onConflict: 'user_id,department_id' }
    );

    // If DEPARTMENT account, link head_user_id on departments if not already set
    if (finalRole === 'DEPARTMENT') {
      await adminClient
        .from('departments')
        .update({ head_user_id: newUserId, updated_at: new Date().toISOString() })
        .eq('id', finalDepartmentId)
        .is('head_user_id', null);
    }

    return jsonResponse({
      success: true,
      user_id: newUserId,
      employee_id: assignedEmployeeId,
      department_id: finalDepartmentId,
      system_role: finalRole,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unexpected server error';
    return jsonResponse({ success: false, error: msg }, 500);
  }
});
