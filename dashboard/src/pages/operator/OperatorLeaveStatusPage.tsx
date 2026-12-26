import React, { useEffect, useState } from 'react';
import { CalendarClock, CheckCircle2, Clock, RefreshCw, ShieldAlert } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { LeaveService } from '../../services/leaveService';
import { SorynthLogo } from '../../components/common/SorynthLogo';
import type { LeaveRequest } from '../../types';

function computeRemainingDays(endDate: string): number {
  const end = new Date(`${endDate}T23:59:59`);
  const now = new Date();
  const diffMs = end.getTime() - now.getTime();
  return Math.max(0, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));
}

export const OperatorLeaveStatusPage: React.FC = () => {
  const { profile, departmentName, availabilityStatus, refreshProfile } = useAuth();
  const [activeLeave, setActiveLeave] = useState<LeaveRequest | null>(null);
  const [loading, setLoading] = useState(true);
  const [cancelReason, setCancelReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const loadLeave = async () => {
    setLoading(true);
    try {
      const list = await LeaveService.getLeaveRequests();
      const active =
        list.find((l) =>
          ['APPROVED', 'CANCELLATION_PENDING', 'EARLY_RETURN_PENDING'].includes(l.status)
        ) || null;
      setActiveLeave(active);
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to load leave details',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadLeave();
  }, []);

  const handleRequestCancellation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeLeave) return;
    setSubmitting(true);
    setFeedback(null);
    try {
      await LeaveService.requestLeaveCancellation(
        activeLeave.id,
        cancelReason.trim() || 'Operator requested cancellation of approved leave'
      );
      setCancelReason('');
      await Promise.all([loadLeave(), refreshProfile()]);
      setFeedback({
        type: 'success',
        message:
          'Leave cancellation request submitted to your Department. Access remains restricted until approved by Department staff.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to submit cancellation request',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const remainingDays = activeLeave ? computeRemainingDays(activeLeave.end_date) : null;
  const isCancellationPending =
    activeLeave?.status === 'CANCELLATION_PENDING';

  return (
    <div className="max-w-2xl mx-auto space-y-6 py-4">
      <div className="glass-panel rounded-[24px] p-6 border border-amber-500/35 bg-amber-500/[0.04] space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <SorynthLogo size="md" />
            <div>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-amber-500/20 text-amber-400 border border-amber-500/35 mb-1">
                <Clock className="w-3 h-3" />
                <span>Approved Leave Active — Operational Access Restricted</span>
              </span>
              <h1 className="text-lg font-extrabold text-slate-900 dark:text-white">
                Leave Status &amp; Reactivation Portal
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-300">
                {profile?.full_name} • {departmentName || 'Department'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              void loadLeave();
              void refreshProfile();
            }}
            className="p-2 rounded-xl bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-slate-300 hover:text-white"
            title="Refresh leave status"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        <div className="p-4 rounded-2xl bg-white/70 dark:bg-[#0B1426]/80 border border-black/[0.06] dark:border-white/[0.08] text-xs space-y-3">
          {loading ? (
            <p className="text-slate-500 py-4 text-center">Loading active leave details...</p>
          ) : activeLeave ? (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div>
                  <span className="text-[10px] uppercase text-slate-500 dark:text-slate-400 block">
                    Leave Status
                  </span>
                  <span className="font-extrabold text-amber-400">
                    {activeLeave.status}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] uppercase text-slate-500 dark:text-slate-400 block">
                    Leave Period
                  </span>
                  <span className="font-mono font-semibold text-slate-900 dark:text-white">
                    {activeLeave.start_date} → {activeLeave.end_date}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] uppercase text-slate-500 dark:text-slate-400 block">
                    Remaining Duration
                  </span>
                  <span className="font-bold text-slate-900 dark:text-white">
                    {remainingDays} day{remainingDays === 1 ? '' : 's'}
                  </span>
                </div>
              </div>

              <div className="pt-2 border-t border-black/[0.05] dark:border-white/[0.06]">
                <span className="text-[10px] uppercase text-slate-500 dark:text-slate-400 block">
                  Leave Reason
                </span>
                <p className="text-slate-800 dark:text-slate-200 mt-0.5">{activeLeave.reason}</p>
              </div>

              {(activeLeave.reviewed_at || activeLeave.review_remark) && (
                <div className="pt-2 border-t border-black/[0.05] dark:border-white/[0.06]">
                  <span className="text-[10px] uppercase text-slate-500 dark:text-slate-400 block">
                    Department Review / Remarks
                  </span>
                  <p className="text-slate-800 dark:text-slate-200 mt-0.5">
                    {activeLeave.review_remark || 'Approved by Department'}
                    {activeLeave.reviewed_at
                      ? ` • ${new Date(activeLeave.reviewed_at).toLocaleString()}`
                      : ''}
                  </p>
                </div>
              )}
            </>
          ) : (
            <div className="flex items-center gap-2 text-amber-400">
              <CalendarClock className="w-4 h-4 shrink-0" />
              <span>Your account is currently marked {availabilityStatus || 'ON_LEAVE'}.</span>
            </div>
          )}
        </div>

        {feedback && (
          <div
            className={`p-3 rounded-xl text-xs font-medium border flex items-start gap-2 ${
              feedback.type === 'success'
                ? 'bg-ios-green/15 border-ios-green/35 text-ios-green'
                : 'bg-ios-red/15 border-ios-red/35 text-ios-red'
            }`}
          >
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span>{feedback.message}</span>
          </div>
        )}

        {activeLeave && !isCancellationPending ? (
          <form onSubmit={handleRequestCancellation} className="space-y-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Cancellation Reason (Optional)
              </label>
              <input
                type="text"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="Explain why you want to return to active duty early..."
                className="w-full px-3.5 py-2.5 rounded-xl border border-black/[0.08] dark:border-cyan-400/20 bg-white dark:bg-[#0B1426] text-xs text-slate-900 dark:text-white"
              />
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="w-full py-3 px-4 rounded-xl bg-[#FF5500] hover:bg-[#E04B00] text-white text-xs font-extrabold uppercase tracking-wider shadow-sm transition-all disabled:opacity-50"
            >
              {submitting ? 'Submitting Request...' : 'Request Leave Cancellation'}
            </button>
          </form>
        ) : isCancellationPending ? (
          <div className="p-3.5 rounded-xl bg-cyan-500/10 border border-cyan-500/30 text-xs text-sky-700 dark:text-[#22D3EE] font-semibold">
            Your leave cancellation request is pending Department review. Normal operational access will automatically unlock once your Department approves it.
          </div>
        ) : null}
      </div>
    </div>
  );
};
