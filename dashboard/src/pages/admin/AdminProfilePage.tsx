import React, { useState } from 'react';
import { ShieldCheck, KeyRound } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { GlassCard } from '../../components/common/GlassCard';
import { validatePasswordStrength } from '../../utils/operatorUtils';

export const AdminProfilePage: React.FC = () => {
  const { profile, user, employeeId, changePassword, signOut } = useAuth();
  const [newPassword, setNewPassword] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [isError, setIsError] = useState(false);

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    const check = validatePasswordStrength(newPassword);
    if (!check.isValid) {
      setIsError(true);
      setStatusMsg(check.error || 'Weak password');
      return;
    }
    const res = await changePassword(newPassword);
    if (!res.success) {
      setIsError(true);
      setStatusMsg(res.error || 'Failed to update password');
    } else {
      setIsError(false);
      setStatusMsg('Administrator password updated.');
      setNewPassword('');
    }
  };

  return (
    <div className="space-y-6 pb-10">
      <div className="glass-panel rounded-[22px] p-5 border border-black/[0.06] dark:border-cyan-400/15">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-500">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-extrabold text-slate-900 dark:text-white tracking-tight">
              Super Administrator Profile
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-300">
              Command clearance credentials and session security
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <GlassCard title="Clearance Summary">
          <div className="space-y-3 text-xs">
            <div className="flex justify-between py-2 border-b border-black/[0.05] dark:border-white/[0.06]">
              <span className="text-slate-500">Full Name</span>
              <span className="font-semibold">{profile?.full_name || 'Super Admin'}</span>
            </div>
            <div className="flex justify-between py-2 border-b border-black/[0.05] dark:border-white/[0.06]">
              <span className="text-slate-500">Email</span>
              <span className="font-mono">{profile?.email || user?.email}</span>
            </div>
            <div className="flex justify-between py-2 border-b border-black/[0.05] dark:border-white/[0.06]">
              <span className="text-slate-500">Clearance ID</span>
              <span className="font-mono font-bold text-ios-purple">{employeeId || 'ADM-001'}</span>
            </div>
            <div className="pt-2">
              <button
                type="button"
                onClick={() => signOut()}
                className="px-4 py-2 rounded-full bg-ios-red/15 text-ios-red font-semibold"
              >
                Sign Out
              </button>
            </div>
          </div>
        </GlassCard>

        <GlassCard title="Update Password" headerAction={<KeyRound className="w-4 h-4 text-ios-blue" />}>
          <form onSubmit={handleChangePassword} className="space-y-3 text-xs">
            {statusMsg && (
              <div
                className={`p-3 rounded-xl font-medium ${
                  isError ? 'bg-ios-red/15 text-ios-red' : 'bg-ios-green/15 text-ios-green'
                }`}
              >
                {statusMsg}
              </div>
            )}
            <input
              type="password"
              required
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="New password (min 12 chars + symbols)"
              className="w-full px-3.5 py-2.5 rounded-[12px] border border-black/[0.08] dark:border-cyan-400/15 bg-slate-50 dark:bg-[#0b132b]/70 focus:outline-none focus:ring-2 focus:ring-cyan-400/40"
            />
            <button
              type="submit"
              className="px-4 py-2.5 rounded-[12px] bg-gradient-to-r from-[#1463d9] to-[#0891b2] text-white font-semibold shadow-ios-pill"
            >
              Update Admin Password
            </button>
          </form>
        </GlassCard>
      </div>
    </div>
  );
};
