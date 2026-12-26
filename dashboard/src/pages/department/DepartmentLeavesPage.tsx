import React, { useCallback, useEffect, useState } from 'react';
import { CalendarClock, Check, X, RefreshCw, Users } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { LeaveService } from '../../services/leaveService';
import { OperatorService } from '../../services/operatorService';
import { GlassCard } from '../../components/common/GlassCard';
import type { LeaveRequest, UserProfile } from '../../types';

export const DepartmentLeavesPage: React.FC = () => {
  const { departmentId, departmentName } = useAuth();
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [operators, setOperators] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Review Modal
  const [reviewTarget, setReviewTarget] = useState<{
    leave: LeaveRequest;
    decision:
      | 'APPROVE'
      | 'REJECT'
      | 'APPROVE_CANCELLATION'
      | 'REJECT_CANCELLATION'
      | 'APPROVE_EARLY_RETURN'
      | 'REJECT_EARLY_RETURN';
    label: string;
  } | null>(null);
  const [remark, setRemark] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [lvs, ops] = await Promise.all([
        LeaveService.getLeaveRequests(),
        OperatorService.getOperators(),
      ]);
      setLeaves(lvs);
      setOperators(
        ops.filter((o) => o.department_id === departmentId && o.system_role === 'RESCUE_OPERATOR')
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load department leaves');
    } finally {
      setLoading(false);
    }
  }, [departmentId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleConfirmReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewTarget) return;
    setSubmitting(true);
    setError(null);
    try {
      await LeaveService.reviewLeave(reviewTarget.leave.id, reviewTarget.decision, remark.trim() || undefined);
      setSuccess(`Updated leave request for ${reviewTarget.leave.operator_name}.`);
      setReviewTarget(null);
      setRemark('');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Review action failed');
    } finally {
      setSubmitting(false);
    }
  };

  const pendingActionLeaves = leaves.filter((l) =>
    ['PENDING', 'CANCELLATION_PENDING', 'EARLY_RETURN_PENDING'].includes(l.status)
  );
  const availableCount = operators.filter(
    (o) => o.is_active && o.availability_status !== 'ON_LEAVE' && o.availability_status !== 'UNAVAILABLE'
  ).length;
  const onLeaveCount = operators.filter((o) => o.availability_status === 'ON_LEAVE').length;

  return (
    <div className="space-y-6">
      <div className="glass-panel rounded-[22px] p-5 flex flex-wrap items-center justify-between gap-4 border border-black/[0.06] dark:border-cyan-400/15">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-500">
            <CalendarClock className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-extrabold text-slate-900 dark:text-white tracking-tight">
              {departmentName || 'Department'} Leave Management
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-300">
              Approve/reject leave, review cancellation &amp; early-return requests, and track operator availability
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-ios-green/15 text-ios-green border border-ios-green/30 text-xs font-semibold">
            <Users className="w-3.5 h-3.5" />
            <span>{availableCount} Available • {onLeaveCount} On Leave</span>
          </div>
          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-[#102438] border border-black/[0.06] dark:border-cyan-400/15 text-xs font-semibold text-slate-700 dark:text-white"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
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

      {/* Pending Action Queue */}
      <GlassCard
        title="Action Required Queue"
        subtitle={`${pendingActionLeaves.length} pending leave, cancellation, or early-return request(s)`}
      >
        <div className="space-y-3">
          {pendingActionLeaves.map((lr) => (
            <div
              key={lr.id}
              className="p-4 rounded-2xl bg-slate-100/70 dark:bg-[#0b132b]/70 border border-black/[0.05] dark:border-cyan-400/15 flex flex-wrap items-center justify-between gap-4"
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-bold text-slate-900 dark:text-white">{lr.operator_name}</span>
                  <span className="text-[11px] font-mono text-slate-500">{lr.operator_employee_id}</span>
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-500 border border-amber-500/30">
                    {lr.status}
                  </span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  <strong>{lr.leave_type}</strong> • {lr.start_date} → {lr.end_date}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">Reason: {lr.reason}</p>
                {lr.status === 'CANCELLATION_PENDING' && lr.cancellation_reason && (
                  <p className="text-xs text-amber-500">Cancellation Reason: {lr.cancellation_reason}</p>
                )}
                {lr.status === 'EARLY_RETURN_PENDING' && (
                  <p className="text-xs text-cyan-400">
                    Requested Early Return: {lr.early_return_date}{' '}
                    {lr.early_return_reason ? `(${lr.early_return_reason})` : ''}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {lr.status === 'PENDING' && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        setReviewTarget({ leave: lr, decision: 'APPROVE', label: 'Approve Leave Request' })
                      }
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-ios-green text-white text-xs font-semibold"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Approve</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setReviewTarget({ leave: lr, decision: 'REJECT', label: 'Reject Leave Request' })
                      }
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-ios-red text-white text-xs font-semibold"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>Reject</span>
                    </button>
                  </>
                )}

                {lr.status === 'CANCELLATION_PENDING' && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        setReviewTarget({
                          leave: lr,
                          decision: 'APPROVE_CANCELLATION',
                          label: 'Approve Leave Cancellation',
                        })
                      }
                      className="px-3 py-1.5 rounded-xl bg-ios-green text-white text-xs font-semibold"
                    >
                      Approve Cancellation
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setReviewTarget({
                          leave: lr,
                          decision: 'REJECT_CANCELLATION',
                          label: 'Reject Leave Cancellation',
                        })
                      }
                      className="px-3 py-1.5 rounded-xl bg-ios-red text-white text-xs font-semibold"
                    >
                      Reject Cancellation
                    </button>
                  </>
                )}

                {lr.status === 'EARLY_RETURN_PENDING' && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        setReviewTarget({
                          leave: lr,
                          decision: 'APPROVE_EARLY_RETURN',
                          label: 'Approve Early Return',
                        })
                      }
                      className="px-3 py-1.5 rounded-xl bg-ios-green text-white text-xs font-semibold"
                    >
                      Approve Early Return
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setReviewTarget({
                          leave: lr,
                          decision: 'REJECT_EARLY_RETURN',
                          label: 'Reject Early Return',
                        })
                      }
                      className="px-3 py-1.5 rounded-xl bg-ios-red text-white text-xs font-semibold"
                    >
                      Reject Early Return
                    </button>
                  </>
                )}
              </div>
            </div>
          ))}
          {pendingActionLeaves.length === 0 && (
            <p className="text-xs text-slate-500 py-6 text-center">No pending leave actions.</p>
          )}
        </div>
      </GlassCard>

      {/* Department Leave History */}
      <GlassCard title="Department Leave History" subtitle={`${leaves.length} total record(s)`}>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-black/[0.06] dark:border-cyan-400/12 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-300">
                <th className="py-2.5 pr-3">Operator</th>
                <th className="py-2.5 px-3">Type</th>
                <th className="py-2.5 px-3">Period</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 pl-3">Remark</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[0.05] dark:divide-white/[0.06]">
              {leaves.map((lr) => (
                <tr key={lr.id}>
                  <td className="py-3 pr-3 font-semibold text-slate-900 dark:text-white">
                    {lr.operator_name}
                  </td>
                  <td className="py-3 px-3 font-mono text-[11px]">{lr.leave_type}</td>
                  <td className="py-3 px-3 font-mono text-[11px] whitespace-nowrap">
                    {lr.start_date} → {lr.end_date}
                  </td>
                  <td className="py-3 px-3">
                    <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-cyan-500/15 text-sky-700 dark:text-[#48cae4] border border-cyan-500/30">
                      {lr.status}
                    </span>
                  </td>
                  <td className="py-3 pl-3 text-slate-500 dark:text-slate-400">
                    {lr.review_remark || lr.admin_override_reason || '—'}
                  </td>
                </tr>
              ))}
              {leaves.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-500">
                    No leave history recorded for this department.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </GlassCard>

      {/* Review Remark Modal */}
      {reviewTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="glass-panel rounded-[24px] p-6 w-full max-w-md space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">{reviewTarget.label}</h3>
              <button type="button" onClick={() => setReviewTarget(null)} className="p-1 text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleConfirmReview} className="space-y-3">
              <div>
                <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">
                  Optional Review Remark
                </label>
                <textarea
                  rows={3}
                  value={remark}
                  onChange={(e) => setRemark(e.target.value)}
                  placeholder="Add an optional remark for the operator..."
                  className="w-full px-3 py-2.5 rounded-xl border border-black/[0.1] dark:border-cyan-400/20 bg-slate-50 dark:bg-[#0b132b] text-xs text-slate-900 dark:text-white"
                />
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 rounded-xl bg-gradient-to-r from-[#1463d9] to-[#0891b2] text-white text-xs font-semibold"
              >
                {submitting ? 'Submitting...' : 'Confirm Decision'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
