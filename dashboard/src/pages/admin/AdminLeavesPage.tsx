import React, { useEffect, useState } from 'react';
import { CalendarClock, ShieldAlert, RefreshCw, History, X } from 'lucide-react';
import { LeaveService } from '../../services/leaveService';
import { DepartmentService } from '../../services/departmentService';
import { GlassCard } from '../../components/common/GlassCard';
import type { Department, LeaveAuditLog, LeaveRequest, LeaveStatus } from '../../types';

export const AdminLeavesPage: React.FC = () => {
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [auditLogs, setAuditLogs] = useState<LeaveAuditLog[]>([]);
  const [deptFilter, setDeptFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Emergency Override Modal
  const [overrideTarget, setOverrideTarget] = useState<LeaveRequest | null>(null);
  const [overrideStatus, setOverrideStatus] = useState<'APPROVED' | 'REJECTED' | 'CANCELLED' | 'OVERRIDDEN' | 'EXPIRED' | 'EARLY_RETURNED'>('CANCELLED');
  const [overrideReason, setOverrideReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadData = async () => {
    setLoading(true);
    setError(null);
    try {
      const [leaveRows, deptRows, logs] = await Promise.all([
        LeaveService.getLeaveRequests(),
        DepartmentService.getDepartments(),
        LeaveService.getLeaveAuditLogs(100),
      ]);
      setLeaves(leaveRows);
      setDepartments(deptRows);
      setAuditLogs(logs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load global leave data');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  const filteredLeaves = leaves.filter((l) => {
    if (deptFilter !== 'ALL' && l.department_id !== deptFilter) return false;
    if (statusFilter !== 'ALL' && l.status !== statusFilter) return false;
    return true;
  });

  const handleOverrideSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!overrideTarget) return;
    if (overrideReason.trim().length < 5) {
      setError('Mandatory override reason must be at least 5 characters.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await LeaveService.adminEmergencyOverride(
        overrideTarget.id,
        overrideStatus,
        overrideReason.trim()
      );
      setSuccess(`Emergency override applied to ${overrideTarget.operator_name}'s leave request.`);
      setOverrideTarget(null);
      setOverrideReason('');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Emergency override failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="glass-panel rounded-[22px] p-5 flex flex-wrap items-center justify-between gap-4 border border-black/[0.06] dark:border-cyan-400/15">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-500">
            <CalendarClock className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-extrabold text-slate-900 dark:text-white tracking-tight">
              Global Leave Governance &amp; Audit
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-300">
              Monitor department-wise leave statistics, review exceptional cases, and perform emergency overrides
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadData()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-[#102438] border border-black/[0.06] dark:border-cyan-400/15 text-xs font-semibold text-slate-700 dark:text-white"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Sync &amp; Refresh</span>
        </button>
      </div>

      {error && (
        <div className="p-3.5 rounded-[16px] bg-ios-red/15 border border-ios-red/30 text-xs text-ios-red font-medium">
          {error}
        </div>
      )}
      {success && (
        <div className="p-3.5 rounded-[16px] bg-ios-green/15 border border-ios-green/30 text-xs text-ios-green font-medium">
          {success}
        </div>
      )}

      {/* Department-wise Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        {departments.map((d) => {
          const deptLeaves = leaves.filter((l) => l.department_id === d.id);
          const pending = deptLeaves.filter((l) => l.status === 'PENDING').length;
          const active = deptLeaves.filter((l) =>
            ['APPROVED', 'CANCELLATION_PENDING', 'EARLY_RETURN_PENDING'].includes(l.status)
          ).length;
          return (
            <div key={d.id} className="glass-panel rounded-[18px] p-4 space-y-1">
              <p className="text-xs font-bold text-slate-900 dark:text-white truncate">{d.department_name}</p>
              <p className="text-[10px] font-mono text-sky-600 dark:text-[#48cae4]">{d.department_code}</p>
              <div className="flex items-center justify-between pt-2 text-[11px]">
                <span className="text-amber-500 font-semibold">{pending} Pending</span>
                <span className="text-ios-red font-semibold">{active} Active</span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Filter Bar */}
      <div className="glass-panel rounded-[18px] p-4 flex flex-wrap items-center gap-3">
        <select
          value={deptFilter}
          onChange={(e) => setDeptFilter(e.target.value)}
          className="px-3 py-2 rounded-xl border border-black/[0.08] dark:border-cyan-400/15 bg-slate-50 dark:bg-[#0b132b] text-xs text-slate-800 dark:text-white"
        >
          <option value="ALL">All Departments</option>
          {departments.map((d) => (
            <option key={d.id} value={d.id}>
              {d.department_name}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-2 rounded-xl border border-black/[0.08] dark:border-cyan-400/15 bg-slate-50 dark:bg-[#0b132b] text-xs text-slate-800 dark:text-white"
        >
          <option value="ALL">All Statuses</option>
          <option value="PENDING">Pending</option>
          <option value="APPROVED">Approved</option>
          <option value="CANCELLATION_PENDING">Cancellation Pending</option>
          <option value="EARLY_RETURN_PENDING">Early Return Pending</option>
          <option value="REJECTED">Rejected</option>
          <option value="WITHDRAWN">Withdrawn</option>
          <option value="CANCELLED">Cancelled</option>
          <option value="EARLY_RETURNED">Early Returned</option>
          <option value="EXPIRED">Expired</option>
          <option value="OVERRIDDEN">Overridden</option>
        </select>
      </div>

      {/* Global Leave Table */}
      <GlassCard title="All Department Leave Requests" subtitle={`${filteredLeaves.length} record(s)`}>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-black/[0.06] dark:border-cyan-400/12 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-300">
                <th className="py-2.5 pr-3">Operator</th>
                <th className="py-2.5 px-3">Department</th>
                <th className="py-2.5 px-3">Type</th>
                <th className="py-2.5 px-3">Dates</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3">Reason / Remark</th>
                <th className="py-2.5 pl-3 text-right">Override</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[0.05] dark:divide-white/[0.06]">
              {filteredLeaves.map((lr) => (
                <tr key={lr.id}>
                  <td className="py-3 pr-3">
                    <div className="font-semibold text-slate-900 dark:text-white">{lr.operator_name}</div>
                    <div className="text-[10px] font-mono text-slate-500">{lr.operator_employee_id}</div>
                  </td>
                  <td className="py-3 px-3">{lr.department_name}</td>
                  <td className="py-3 px-3 font-mono text-[11px]">{lr.leave_type}</td>
                  <td className="py-3 px-3 font-mono text-[11px] whitespace-nowrap">
                    {lr.start_date} → {lr.end_date}
                  </td>
                  <td className="py-3 px-3">
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-cyan-500/15 text-sky-700 dark:text-[#48cae4] border border-cyan-500/30">
                      {lr.status}
                    </span>
                  </td>
                  <td className="py-3 px-3 max-w-xs truncate" title={lr.reason}>
                    {lr.reason}
                  </td>
                  <td className="py-3 pl-3 text-right">
                    <button
                      type="button"
                      onClick={() => {
                        setOverrideTarget(lr);
                        setOverrideStatus('CANCELLED');
                        setOverrideReason('');
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-300 border border-amber-500/30 text-[11px] font-semibold"
                    >
                      <ShieldAlert className="w-3 h-3" />
                      <span>Override</span>
                    </button>
                  </td>
                </tr>
              ))}
              {filteredLeaves.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500">
                    No leave requests found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </GlassCard>

      {/* Complete Leave Audit History */}
      <GlassCard
        title="Leave Audit History"
        subtitle="Immutable record of approvals, rejections, cancellations, early returns, auto-expirations, and overrides"
        badge={<History className="w-4 h-4 text-cyan-400" />}
      >
        <div className="space-y-2 max-h-80 overflow-y-auto">
          {auditLogs.map((log) => (
            <div
              key={log.id}
              className="p-3 rounded-xl bg-slate-100/70 dark:bg-[#0b132b]/70 border border-black/[0.04] dark:border-cyan-400/10 flex flex-wrap items-center justify-between gap-2 text-xs"
            >
              <div>
                <span className="font-bold text-slate-900 dark:text-white">{log.action}</span>
                <span className="text-slate-500 mx-2">•</span>
                <span className="font-mono text-[11px] text-sky-600 dark:text-[#48cae4]">
                  {log.previous_status || 'NEW'} → {log.new_status || log.action}
                </span>
                {log.details && <p className="text-[11px] text-slate-500 mt-0.5">{log.details}</p>}
              </div>
              <span className="text-[10px] font-mono text-slate-400">
                {log.actor_role || 'SYSTEM'} • {new Date(log.created_at).toLocaleString()}
              </span>
            </div>
          ))}
          {auditLogs.length === 0 && (
            <p className="text-xs text-slate-500 text-center py-6">No audit entries yet.</p>
          )}
        </div>
      </GlassCard>

      {/* Emergency Override Modal */}
      {overrideTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="glass-panel rounded-[24px] p-6 w-full max-w-md space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Emergency Leave Override
              </h3>
              <button type="button" onClick={() => setOverrideTarget(null)} className="p-1 text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-300">
              Operator: <strong>{overrideTarget.operator_name}</strong> ({overrideTarget.start_date} →{' '}
              {overrideTarget.end_date})
            </p>
            <form onSubmit={handleOverrideSubmit} className="space-y-3">
              <div>
                <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">
                  Target Status
                </label>
                <select
                  value={overrideStatus}
                  onChange={(e) => setOverrideStatus(e.target.value as Extract<LeaveStatus, 'APPROVED' | 'REJECTED' | 'CANCELLED' | 'OVERRIDDEN' | 'EXPIRED' | 'EARLY_RETURNED'>)}
                  className="w-full px-3 py-2.5 rounded-xl border border-black/[0.1] dark:border-cyan-400/20 bg-slate-50 dark:bg-[#0b132b] text-xs text-slate-900 dark:text-white"
                >
                  <option value="CANCELLED">CANCELLED (Restore Availability)</option>
                  <option value="OVERRIDDEN">OVERRIDDEN (Restore Availability)</option>
                  <option value="EARLY_RETURNED">EARLY_RETURNED (Restore Availability)</option>
                  <option value="EXPIRED">EXPIRED (Restore Availability)</option>
                  <option value="APPROVED">APPROVED (Mark On Leave)</option>
                  <option value="REJECTED">REJECTED (Restore Availability)</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">
                  Mandatory Override Reason
                </label>
                <textarea
                  required
                  minLength={5}
                  rows={3}
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                  placeholder="Enter mandatory operational justification..."
                  className="w-full px-3 py-2.5 rounded-xl border border-black/[0.1] dark:border-cyan-400/20 bg-slate-50 dark:bg-[#0b132b] text-xs text-slate-900 dark:text-white"
                />
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-semibold"
              >
                {submitting ? 'Applying Override...' : 'Confirm Emergency Override'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
