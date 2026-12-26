import { describe, it, expect } from 'vitest';
import edgeFunctionSource from '../../../supabase/functions/create-operator/index.ts?raw';

const PROTECTED_SUPER_ADMIN_UUID = 'b2ab7209-5bc9-4e21-91ea-d02f92ae40aa';
const PROTECTED_SUPER_ADMIN_EMAIL = 'admin@sorynth.org';

function evaluateCallerAuth(
  callerId: string,
  callerEmail: string,
  callerOp: { role?: string | null; status?: string | null; department_id?: string | null } | null
) {
  const callerRoleUpper = String(callerOp?.role || '').trim().toUpperCase();
  const callerStatusLower = String(callerOp?.status || '').trim().toLowerCase();
  const callerIsActive = Boolean(callerOp) && callerStatusLower === 'active';

  const isSuperAdmin =
    callerIsActive &&
    (
      callerId === PROTECTED_SUPER_ADMIN_UUID ||
      callerEmail.toLowerCase() === PROTECTED_SUPER_ADMIN_EMAIL ||
      callerRoleUpper === 'ADMIN' ||
      callerRoleUpper === 'SUPER_ADMIN'
    );

  const isDepartmentAdmin =
    !isSuperAdmin &&
    callerIsActive &&
    callerRoleUpper === 'DEPARTMENT' &&
    Boolean(callerOp?.department_id);

  return { isSuperAdmin, isDepartmentAdmin };
}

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

describe('Edge Function create-operator: Super Admin UUID & Authorization Protection', () => {
  it('enforces active operator_profiles record for isSuperAdmin and protects primary admin in delete_operator, toggle_status, and reset_password', () => {
    expect(edgeFunctionSource).toContain('const callerIsActive = Boolean(callerOp) && callerStatusLower === \'active\'');
    expect(edgeFunctionSource).toContain('function isProtectedSuperAdminTarget');
    expect(edgeFunctionSource).toContain('if (targetUserId === PROTECTED_SUPER_ADMIN_UUID)');
    expect(edgeFunctionSource).toContain("if (isProtectedSuperAdminTarget(targetUserId, targetOp))");
    expect(edgeFunctionSource).toContain("roleUpper === 'ADMIN'");
    expect(edgeFunctionSource).toContain("roleUpper === 'SUPER_ADMIN'");
    expect(edgeFunctionSource).toContain("emailLower === PROTECTED_SUPER_ADMIN_EMAIL");
  });

  it('blocks another admin attempting to delete the primary production admin UUID', () => {
    const blocked = isProtectedSuperAdminTarget(PROTECTED_SUPER_ADMIN_UUID, {
      role: 'operator',
      email: 'other@sorynth.org',
    });
    expect(blocked).toBe(true);
  });

  it('blocks attempting to delete, disable, or reset another SUPER_ADMIN or admin@sorynth.org', () => {
    expect(
      isProtectedSuperAdminTarget('local-second-admin-uuid', {
        role: 'super_admin',
        email: 'second.admin@sorynth.org',
      })
    ).toBe(true);

    expect(
      isProtectedSuperAdminTarget('local-admin-uuid', {
        role: 'admin',
        email: 'local@sorynth.org',
      })
    ).toBe(true);

    expect(
      isProtectedSuperAdminTarget('random-uuid', {
        role: 'operator',
        email: 'ADMIN@SORYNTH.ORG',
      })
    ).toBe(true);

    expect(
      isProtectedSuperAdminTarget('normal-op-uuid', {
        role: 'RESCUE_OPERATOR',
        email: 'op1@sorynth.org',
      })
    ).toBe(false);
  });

  it('allows a local admin with a different UUID and active admin role', () => {
    const auth = evaluateCallerAuth('11111111-2222-3333-4444-555555555555', 'local-admin@sorynth.org', {
      role: 'admin',
      status: 'active',
    });
    expect(auth.isSuperAdmin).toBe(true);
    expect(auth.isDepartmentAdmin).toBe(false);
  });

  it('rejects an inactive admin or caller with missing operator_profiles record', () => {
    const inactiveAuth = evaluateCallerAuth(PROTECTED_SUPER_ADMIN_UUID, PROTECTED_SUPER_ADMIN_EMAIL, {
      role: 'admin',
      status: 'inactive',
    });
    expect(inactiveAuth.isSuperAdmin).toBe(false);
    expect(inactiveAuth.isDepartmentAdmin).toBe(false);

    const missingProfileAuth = evaluateCallerAuth(PROTECTED_SUPER_ADMIN_UUID, PROTECTED_SUPER_ADMIN_EMAIL, null);
    expect(missingProfileAuth.isSuperAdmin).toBe(false);
  });
});
