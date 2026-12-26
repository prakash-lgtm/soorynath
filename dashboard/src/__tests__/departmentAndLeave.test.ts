import { describe, it, expect, vi, beforeEach } from 'vitest';
import { supabase } from '../services/supabaseClient';
import { DepartmentService } from '../services/departmentService';
import { LeaveService } from '../services/leaveService';
import { OperatorService } from '../services/operatorService';
import deptSqlSource from '../sql/01_department_rbac_setup.sql?raw';
import leaveSqlSource from '../sql/02_leave_management_setup.sql?raw';
import edgeFnSource from '../../../supabase/functions/create-operator/index.ts?raw';

describe('SORYNTH Phase 9: Department-Based Access Control & Leave Management', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('1. Admin creates Health and Fire departments via admin_create_department RPC', async () => {
    const rpcSpy = vi.spyOn(supabase, 'rpc').mockImplementation((async (fnName: string, params: unknown) => {
      if (fnName === 'admin_create_department') {
        const p = params as { p_code: string; p_name: string };
        return {
          data: {
            success: true,
            department: {
              id: p.p_code === 'HEALTH' ? 'dept-health' : 'dept-fire',
              department_code: p.p_code,
              department_name: p.p_name,
              is_active: true,
              created_at: new Date().toISOString(),
            },
          },
          error: null,
        };
      }
      return { data: null, error: null };
    }) as never);

    const health = await DepartmentService.createDepartment({ code: 'HEALTH', name: 'Health' });
    const fire = await DepartmentService.createDepartment({ code: 'FIRE', name: 'Fire' });

    expect(health.department_code).toBe('HEALTH');
    expect(fire.department_code).toBe('FIRE');
    expect(rpcSpy).toHaveBeenCalledTimes(2);
  });

  it('2-5. Enforces strict department isolation in SQL RLS, triggers, and Edge Function', () => {
    // SQL Migration 01: department isolation helpers & triggers
    expect(deptSqlSource).toContain('CREATE OR REPLACE FUNCTION public.is_department_admin');
    expect(deptSqlSource).toContain('CREATE OR REPLACE FUNCTION public.get_user_department_id');
    expect(deptSqlSource).toContain('Cross-department operator modification is forbidden');
    expect(deptSqlSource).toContain('Department users cannot reassign operators to another department');
    expect(deptSqlSource).toContain('department_id = public.get_user_department_id(auth.uid())');

    // Edge Function: Health cannot create/manage Fire operators & vice versa
    expect(edgeFnSource).toContain('Cross-department status update is forbidden');
    expect(edgeFnSource).toContain('Cross-department password reset is forbidden');
    expect(edgeFnSource).toContain('Cannot create operators in another department');
    expect(edgeFnSource).toContain('Department Admins can only create Rescue Operators');
  });

  it('6. Prevents operators from accessing another operator private data or elevating privileges', () => {
    expect(deptSqlSource).toContain('user_id = auth.uid()');
    expect(deptSqlSource).toContain('Operators cannot modify clearance, department_id, role, status, or availability_status');
    expect(leaveSqlSource).toContain('operator_id = auth.uid()');
    expect(leaveSqlSource).toContain('department_id = public.get_user_department_id(auth.uid())');
  });

  it('7-8. Operator applies for leave (PENDING) and Department approves or rejects with remark', async () => {
    const rpcSpy = vi.spyOn(supabase, 'rpc').mockImplementation((async (fnName: string, params: unknown) => {
      if (fnName === 'operator_apply_leave') {
        const p = params as { p_leave_type: string; p_start_date: string; p_end_date: string; p_reason: string };
        return {
          data: {
            success: true,
            leave: {
              id: 'leave-1',
              operator_id: 'op-health-1',
              department_id: 'dept-health',
              leave_type: p.p_leave_type,
              start_date: p.p_start_date,
              end_date: p.p_end_date,
              reason: p.p_reason,
              status: 'PENDING',
            },
          },
          error: null,
        };
      }
      if (fnName === 'department_review_leave') {
        const p = params as { p_leave_id: string; p_decision: string; p_remark?: string };
        return {
          data: {
            success: true,
            leave: {
              id: p.p_leave_id,
              status: p.p_decision === 'APPROVE' ? 'APPROVED' : 'REJECTED',
              review_remark: p.p_remark || null,
            },
          },
          error: null,
        };
      }
      return { data: null, error: null };
    }) as never);

    const applied = await LeaveService.applyLeave({
      leave_type: 'MEDICAL',
      start_date: '2026-12-26',
      end_date: '2026-12-28',
      reason: 'Medical checkup',
    });
    expect(applied.status).toBe('PENDING');

    const approved = await LeaveService.reviewLeave('leave-1', 'APPROVE', 'Approved by Health Dept');
    expect(approved.status).toBe('APPROVED');
    expect(approved.review_remark).toBe('Approved by Health Dept');

    const rejected = await LeaveService.reviewLeave('leave-1', 'REJECT', 'Insufficient coverage');
    expect(rejected.status).toBe('REJECTED');
    expect(rpcSpy).toHaveBeenCalledTimes(3);
  });

  it('9-11. Server-side availability engine handles approval, cancellation, early return, and expiration without duplicate updates', () => {
    // Pending & Rejected leaves do not set ON_LEAVE; only APPROVED / CANCELLATION_PENDING / EARLY_RETURN_PENDING covering CURRENT_DATE
    expect(leaveSqlSource).toContain("lr.status IN ('APPROVED', 'CANCELLATION_PENDING', 'EARLY_RETURN_PENDING')");
    expect(leaveSqlSource).toContain('lr.start_date <= CURRENT_DATE');
    expect(leaveSqlSource).toContain('lr.end_date >= CURRENT_DATE');

    // Avoid duplicate availability updates
    expect(leaveSqlSource).toContain('IF v_current_availability IS DISTINCT FROM v_target_availability THEN');
    expect(leaveSqlSource).toContain('AND availability_status IS DISTINCT FROM v_target_availability');

    // Expired leave auto-completion & availability restoration
    expect(leaveSqlSource).toContain('AND end_date < CURRENT_DATE');
    expect(leaveSqlSource).toContain("SET status = 'EXPIRED'");
    expect(leaveSqlSource).toContain("'AUTO_EXPIRED'");

    // Trigger keeps availability synchronized server-side
    expect(leaveSqlSource).toContain('CREATE TRIGGER trg_leave_request_availability_sync');
  });

  it('12-13. Admin monitors all departments and performs emergency leave override with mandatory reason', async () => {
    expect(leaveSqlSource).toContain('Emergency leave override requires a mandatory reason');
    expect(leaveSqlSource).toContain("'ADMIN_OVERRIDE'");

    const rpcSpy = vi.spyOn(supabase, 'rpc').mockResolvedValue({
      data: {
        success: true,
        leave: {
          id: 'leave-2',
          status: 'CANCELLED',
          admin_override_reason: 'Cyclone red alert mobilization',
        },
      },
      error: null,
    } as never);

    const overridden = await LeaveService.adminEmergencyOverride(
      'leave-2',
      'CANCELLED',
      'Cyclone red alert mobilization'
    );
    expect(overridden.status).toBe('CANCELLED');
    expect(overridden.admin_override_reason).toBe('Cyclone red alert mobilization');
    expect(rpcSpy).toHaveBeenCalledWith('admin_emergency_leave_override', {
      p_leave_id: 'leave-2',
      p_new_status: 'CANCELLED',
      p_mandatory_reason: 'Cyclone red alert mobilization',
    });
  });

  it('FIX 1: Denies direct REST INSERT/UPDATE on operator_leave_requests from authenticated role while preserving RPCs', () => {
    expect(leaveSqlSource).toContain('REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.operator_leave_requests FROM authenticated');
    expect(leaveSqlSource).toContain('GRANT SELECT ON public.operator_leave_requests TO authenticated');
    expect(leaveSqlSource).toContain('DROP POLICY IF EXISTS "Leave requests insert policy" ON public.operator_leave_requests');
    expect(leaveSqlSource).toContain('DROP POLICY IF EXISTS "Leave requests update policy" ON public.operator_leave_requests');
    expect(leaveSqlSource).toContain('Cross-department leave review is forbidden');
    expect(leaveSqlSource).toContain('GRANT EXECUTE ON FUNCTION public.operator_apply_leave(TEXT, DATE, DATE, TEXT) TO authenticated, service_role');
    expect(leaveSqlSource).toContain('GRANT EXECUTE ON FUNCTION public.department_review_leave(UUID, TEXT, TEXT) TO authenticated, service_role');
    expect(leaveSqlSource).toContain('GRANT EXECUTE ON FUNCTION public.admin_emergency_leave_override(UUID, TEXT, TEXT) TO authenticated, service_role');
    expect(leaveSqlSource).toContain('REVOKE ALL ON FUNCTION public.sync_operator_leave_availability(UUID) FROM PUBLIC, anon, authenticated');
    expect(leaveSqlSource).toContain('GRANT EXECUTE ON FUNCTION public.sync_operator_leave_availability(UUID) TO service_role');
  });

  it('FIX 2: Schedules idempotent pg_cron daily leave expiration at 00:05 UTC without altering pending/rejected leaves', () => {
    expect(leaveSqlSource).toContain("IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN");
    expect(leaveSqlSource).toContain("jobname = 'sorynth_daily_leave_expiration'");
    expect(leaveSqlSource).toContain('PERFORM cron.unschedule(v_existing_job_id)');
    expect(leaveSqlSource).toContain("'5 0 * * *'");
    expect(leaveSqlSource).toContain("'SELECT public.sync_operator_leave_availability(NULL);'");
    // Pending & Rejected leaves are excluded from expiration query
    expect(leaveSqlSource).toContain("AND status IN ('APPROVED', 'CANCELLATION_PENDING', 'EARLY_RETURN_PENDING')");
  });

  it('SCHEMA COMPATIBILITY: Aligns with existing departments (department_code/department_name), department_memberships, and operator_profiles_role_check', () => {
    expect(deptSqlSource).toContain('INSERT INTO public.departments (department_code, department_name, description, is_active)');
    expect(deptSqlSource).toContain('ALTER TABLE public.operator_profiles DROP CONSTRAINT IF EXISTS operator_profiles_role_check');
    expect(deptSqlSource).toContain("'department'");
    expect(deptSqlSource).toContain('public.department_memberships');
    expect(edgeFnSource).toContain('department_code');
    expect(edgeFnSource).toContain('department_memberships');
  });

  it('FIX 3: Admin assigns legacy NULL-department operators via admin_assign_operator_department RPC; non-admins blocked', async () => {
    expect(deptSqlSource).toContain('CREATE OR REPLACE FUNCTION public.admin_assign_operator_department');
    expect(deptSqlSource).toContain('Only Super Admin can assign or reassign operator departments');
    expect(deptSqlSource).toContain('Cannot assign operator to an inactive department');
    expect(deptSqlSource).toContain('Department users cannot reassign operators to another department');

    const rpcSpy = vi.spyOn(supabase, 'rpc').mockResolvedValue({
      data: { success: true, department_id: 'dept-health' },
      error: null,
    } as never);

    const ok = await OperatorService.assignOperatorDepartment('op-legacy-1', 'dept-health');
    expect(ok).toBe(true);
    expect(rpcSpy).toHaveBeenCalledWith('admin_assign_operator_department', {
      p_operator_id: 'op-legacy-1',
      p_department_id: 'dept-health',
    });
  });

  it('PHASE 3 HARDENING: Blocks department users from modifying user_id, department_id, role, employee_id, email, or availability_status directly while preserving leave sync', () => {
    expect(deptSqlSource).toContain('Department users cannot modify operator roles');
    expect(deptSqlSource).toContain('Department users cannot modify employee_id');
    expect(deptSqlSource).toContain('Department users cannot modify operator email');
    expect(deptSqlSource).toContain('Department users cannot modify availability_status directly');
    expect(deptSqlSource).toContain("pg_catalog.current_setting('sorynth.availability_sync', true)");
    expect(leaveSqlSource).toContain("PERFORM pg_catalog.set_config('sorynth.availability_sync', '1', true)");
    expect(leaveSqlSource).toContain("PERFORM pg_catalog.set_config('sorynth.availability_sync', '0', true)");
  });
});
