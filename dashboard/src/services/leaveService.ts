import { supabase } from './supabaseClient';
import type { LeaveAuditLog, LeaveRequest, LeaveStatus, LeaveType } from '../types';

export class LeaveService {
  /**
   * Fetches leave requests scoped automatically by Supabase RLS:
   * - Admin: all departments
   * - Department: own department only
   * - Operator: own requests only
   */
  static async getLeaveRequests(): Promise<LeaveRequest[]> {
    const { data, error } = await supabase
      .from('operator_leave_requests')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) {
      throw new Error(error.message);
    }

    const rows = (data as LeaveRequest[]) || [];
    if (rows.length === 0) return [];

    // Enrich with operator & department names permitted by RLS
    const opIds = Array.from(new Set(rows.map((r) => r.operator_id).filter(Boolean)));
    const deptIds = Array.from(new Set(rows.map((r) => r.department_id).filter(Boolean)));

    const opMap = new Map<string, { full_name?: string; email?: string; employee_id?: string }>();
    const deptMap = new Map<string, { name?: string; code?: string }>();

    if (opIds.length > 0) {
      const { data: ops } = await supabase
        .from('operator_profiles')
        .select('user_id, full_name, email, employee_id')
        .in('user_id', opIds);
      (ops || []).forEach((o: Record<string, unknown>) => {
        opMap.set(o.user_id as string, {
          full_name: (o.full_name as string) || undefined,
          email: (o.email as string) || undefined,
          employee_id: (o.employee_id as string) || undefined,
        });
      });
    }

    if (deptIds.length > 0) {
      const { data: depts } = await supabase
        .from('departments')
        .select('id, department_name, department_code')
        .in('id', deptIds);
      (depts || []).forEach((d: Record<string, unknown>) => {
        deptMap.set(d.id as string, {
          name: (d.department_name as string) || undefined,
          code: (d.department_code as string) || undefined,
        });
      });
    }

    return rows.map((r) => {
      const op = opMap.get(r.operator_id);
      const dept = deptMap.get(r.department_id);
      return {
        ...r,
        operator_name: op?.full_name || op?.email || 'Operator',
        operator_email: op?.email,
        operator_employee_id: op?.employee_id,
        department_name: dept?.name || 'Department',
        department_code: dept?.code,
      };
    });
  }

  /**
   * Fetches immutable leave audit logs scoped by RLS.
   */
  static async getLeaveAuditLogs(limit = 100): Promise<LeaveAuditLog[]> {
    const { data, error } = await supabase
      .from('operator_leave_audit_logs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error) {
      throw new Error(error.message);
    }

    return (data as LeaveAuditLog[]) || [];
  }

  /**
   * Operator: Apply for leave (status starts as PENDING; availability unchanged).
   */
  static async applyLeave(payload: {
    leave_type: LeaveType;
    start_date: string;
    end_date: string;
    reason: string;
  }): Promise<LeaveRequest> {
    const { data, error } = await supabase.rpc('operator_apply_leave', {
      p_leave_type: payload.leave_type,
      p_start_date: payload.start_date,
      p_end_date: payload.end_date,
      p_reason: payload.reason,
    });

    if (error) {
      throw new Error(error.message);
    }
    if (!data?.success || !data?.leave) {
      throw new Error(data?.error || 'Failed to submit leave request.');
    }

    return data.leave as LeaveRequest;
  }

  /**
   * Operator: Cancel a PENDING leave request.
   */
  static async cancelPendingLeave(leaveId: string): Promise<LeaveRequest> {
    const { data, error } = await supabase.rpc('operator_cancel_pending_leave', {
      p_leave_id: leaveId,
    });

    if (error) {
      throw new Error(error.message);
    }
    return data.leave as LeaveRequest;
  }

  /**
   * Operator: Request cancellation of an APPROVED leave.
   */
  static async requestLeaveCancellation(leaveId: string, reason?: string): Promise<LeaveRequest> {
    const { data, error } = await supabase.rpc('operator_request_leave_cancellation', {
      p_leave_id: leaveId,
      p_reason: reason || null,
    });

    if (error) {
      throw new Error(error.message);
    }
    return data.leave as LeaveRequest;
  }

  /**
   * Operator: Request early return from an APPROVED leave.
   */
  static async requestEarlyReturn(
    leaveId: string,
    earlyReturnDate: string,
    reason?: string
  ): Promise<LeaveRequest> {
    const { data, error } = await supabase.rpc('operator_request_early_return', {
      p_leave_id: leaveId,
      p_early_return_date: earlyReturnDate,
      p_reason: reason || null,
    });

    if (error) {
      throw new Error(error.message);
    }
    return data.leave as LeaveRequest;
  }

  /**
   * Department / Admin: Approve or reject leave, cancellation, or early return.
   */
  static async reviewLeave(
    leaveId: string,
    decision:
      | 'APPROVE'
      | 'REJECT'
      | 'APPROVE_CANCELLATION'
      | 'REJECT_CANCELLATION'
      | 'APPROVE_EARLY_RETURN'
      | 'REJECT_EARLY_RETURN',
    remark?: string
  ): Promise<LeaveRequest> {
    const { data, error } = await supabase.rpc('department_review_leave', {
      p_leave_id: leaveId,
      p_decision: decision,
      p_remark: remark || null,
    });

    if (error) {
      throw new Error(error.message);
    }
    return data.leave as LeaveRequest;
  }

  /**
   * Admin: Emergency leave override with mandatory reason.
   */
  static async adminEmergencyOverride(
    leaveId: string,
    newStatus: Extract<LeaveStatus, 'APPROVED' | 'REJECTED' | 'CANCELLED' | 'OVERRIDDEN' | 'EXPIRED' | 'EARLY_RETURNED'>,
    mandatoryReason: string
  ): Promise<LeaveRequest> {
    const { data, error } = await supabase.rpc('admin_emergency_leave_override', {
      p_leave_id: leaveId,
      p_new_status: newStatus,
      p_mandatory_reason: mandatoryReason,
    });

    if (error) {
      throw new Error(error.message);
    }
    return data.leave as LeaveRequest;
  }
}
