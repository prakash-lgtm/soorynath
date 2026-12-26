import React, { useEffect, useState } from 'react';
import { CalendarPlus, RefreshCw, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { LeaveService } from '../../services/leaveService';
import { GlassCard } from '../../components/common/GlassCard';
import type { LeaveRequest, LeaveType } from '../../types';

export const OperatorLeavesPage: React.FC = () => {
  const { departmentName } = useAuth();
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  // Apply Form
  const [leaveType, setLeaveType] = useState<LeaveType>('MEDICAL');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Cancellation / Early Return Modal
  const [actionModal, setActionModal] = useState<{
    mode: 'CANCEL_APPROVED' | 'EARLY_RETURN';
    leave: LeaveRequest;
  } | null>(null);
  const [actionReason, setActionReason] = useState('');
  const [earlyReturnDate, setEarlyReturnDate] = useState('');

  const loadLeaves = async () => {
    setLoading(true);
    setError(null);
    try {
      const rows = await LeaveService.getLeaveRequests();
      setLeaves(rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load leave history');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadLeaves();
  }, []);

  const handleApply = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setSuccess(null);
    try {
      await LeaveService.applyLeave({
        leave_type: leaveType,
        start_date: startDate,
        end_date: endDate,
        reason,
      });
      setSuccess('Leave request submitted (Status: PENDING).');
      setStartDate('');
      setEndDate('');
      setReason('');
      await loadLeaves();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit leave');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelPending = async (leaveId: string) => {
    setError(null);
    try {
      await LeaveService.cancelPendingLeave(leaveId);
      setSuccess('Pending leave request cancelled.');
      await loadLeaves();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to cancel leave');
    }
  };

  const handleActionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actionModal) return;
    setSubmitting(true);
    setError(null);
    try {
      if (actionModal.mode === 'CANCEL_APPROVED') {
        await LeaveService.requestLeaveCancellation(actionModal.leave.id, actionReason);
        setSuccess('Cancellation request sent to your Department.');
      } else {
        await LeaveService.requestEarlyReturn(actionModal.leave.id, earlyReturnDate, actionReason);
        setSuccess('Early return request sent to your Department.');
      }
      setActionModal(null);
      setActionReason('');
      setEarlyReturnDate('');
      await loadLeaves();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="glass-panel rounded-[22px] p-5 flex flex-wrap items-center justify-between gap-4 border border-black/[0.06] dark:border-cyan-400/15">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center text-cyan-400">
            <CalendarPlus className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-extrabold text-slate-900 dark:text-white tracking-tight">
              My Leave Requests
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-300">
              {departmentName ? `Department: ${departmentName} • ` : ''}Apply for leave, track approval status, and request cancellations or early returns
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadLeaves()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-[#102438] border border-black/[0.06] dark:border-cyan-400/15 text-xs font-semibold text-slate-700 dark:text-white"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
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

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <GlassCard title="Apply for Leave" subtitle="Pending requests do not alter duty availability">
          <form onSubmit={handleApply} className="space-y-3">
            <div>
              <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">Leave Type</label>
              <select
                value={leaveType}
                onChange={(e) => setLeaveType(e.target.value as LeaveType)}
                className="w-full px-3 py-2.5 rounded-xl border border-black/[0.1] dark:border-cyan-400/20 bg-slate-50 dark:bg-[#0b132b] text-xs text-slate-900 dark:text-white"
              >
                <option value="MEDICAL">Medical</option>
                <option value="ANNUAL">Annual</option>
                <option value="EMERGENCY">Emergency</option>
                <option value="PERSONAL">Personal</option>
                <option value="TRAINING">Training</option>
                <option value="OTHER">Other</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">Start Date</label>
                <input
                  type="date"
                  required
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-black/[0.1] dark:border-cyan-400/20 bg-slate-50 dark:bg-[#0b132b] text-xs text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">End Date</label>
                <input
                  type="date"
                  required
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-black/[0.1] dark:border-cyan-400/20 bg-slate-50 dark:bg-[#0b132b] text-xs text-slate-900 dark:text-white"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">Reason</label>
              <textarea
                required
                minLength={3}
                rows={3}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Explain reason for leave..."
                className="w-full px-3 py-2.5 rounded-xl border border-black/[0.1] dark:border-cyan-400/20 bg-slate-50 dark:bg-[#0b132b] text-xs text-slate-900 dark:text-white"
              />
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 rounded-xl bg-gradient-to-r from-[#1463d9] to-[#0891b2] text-white text-xs font-semibold"
            >
              {submitting ? 'Submitting...' : 'Submit Leave Application'}
            </button>
          </form>
        </GlassCard>

        <div className="lg:col-span-2">
          <GlassCard title="Leave Status &amp; History" subtitle={`${leaves.length} total request(s)`}>
            <div className="space-y-3">
              {leaves.map((lr) => (
                <div
                  key={lr.id}
                  className="p-4 rounded-2xl bg-slate-100/70 dark:bg-[#0b132b]/70 border border-black/[0.05] dark:border-cyan-400/10 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-bold text-slate-900 dark:text-white">{lr.leave_type}</span>
                      <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-cyan-500/15 text-sky-700 dark:text-[#48cae4] border border-cyan-500/30">
                        {lr.status}
                      </span>
                    </div>
                    <p className="text-xs font-mono text-slate-500">
                      {lr.start_date} → {lr.end_date}
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-300">{lr.reason}</p>
                    {lr.review_remark && (
                      <p className="text-[11px] text-amber-500">Department Remark: {lr.review_remark}</p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {lr.status === 'PENDING' && (
                      <button
                        type="button"
                        onClick={() => void handleCancelPending(lr.id)}
                        className="px-3 py-1.5 rounded-xl bg-ios-red/15 text-ios-red border border-ios-red/30 text-xs font-semibold"
                      >
                        Cancel Pending
                      </button>
                    )}
                    {lr.status === 'APPROVED' && (
                      <>
                        <button
                          type="button"
                          onClick={() => setActionModal({ mode: 'CANCEL_APPROVED', leave: lr })}
                          className="px-3 py-1.5 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-300 border border-amber-500/30 text-xs font-semibold"
                        >
                          Request Cancellation
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEarlyReturnDate(lr.start_date);
                            setActionModal({ mode: 'EARLY_RETURN', leave: lr });
                          }}
                          className="px-3 py-1.5 rounded-xl bg-cyan-500/15 text-sky-700 dark:text-[#48cae4] border border-cyan-500/30 text-xs font-semibold"
                        >
                          Request Early Return
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
              {leaves.length === 0 && (
                <p className="text-xs text-slate-500 py-8 text-center">No leave applications found.</p>
              )}
            </div>
          </GlassCard>
        </div>
      </div>

      {actionModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="glass-panel rounded-[24px] p-6 w-full max-w-md space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {actionModal.mode === 'CANCEL_APPROVED'
                  ? 'Request Leave Cancellation'
                  : 'Request Early Return'}
              </h3>
              <button type="button" onClick={() => setActionModal(null)} className="p-1 text-slate-400">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleActionSubmit} className="space-y-3">
              {actionModal.mode === 'EARLY_RETURN' && (
                <div>
                  <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">
                    Return Date
                  </label>
                  <input
                    type="date"
                    required
                    min={actionModal.leave.start_date}
                    max={actionModal.leave.end_date}
                    value={earlyReturnDate}
                    onChange={(e) => setEarlyReturnDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-black/[0.1] dark:border-cyan-400/20 bg-slate-50 dark:bg-[#0b132b] text-xs text-slate-900 dark:text-white"
                  />
                </div>
              )}
              <div>
                <label className="block text-[11px] font-semibold uppercase text-slate-500 mb-1">
                  Reason
                </label>
                <textarea
                  rows={3}
                  value={actionReason}
                  onChange={(e) => setActionReason(e.target.value)}
                  placeholder="Provide reason..."
                  className="w-full px-3 py-2.5 rounded-xl border border-black/[0.1] dark:border-cyan-400/20 bg-slate-50 dark:bg-[#0b132b] text-xs text-slate-900 dark:text-white"
                />
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 rounded-xl bg-gradient-to-r from-[#1463d9] to-[#0891b2] text-white text-xs font-semibold"
              >
                {submitting ? 'Submitting...' : 'Send Request'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
