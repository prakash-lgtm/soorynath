import React, { useState } from 'react';
import { UserCheck, KeyRound } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { GlassCard } from '../../components/common/GlassCard';
import { validatePasswordStrength } from '../../utils/operatorUtils';

export const OperatorProfilePage: React.FC = () => {
  const { profile, user, employeeId, operatorRole, changePassword, signOut } = useAuth();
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
      setStatusMsg('Password updated successfully.');
      setNewPassword('');
    }
  };

  return (
    <div className="space-y-6 pb-10">
      <div className="border-b border-black/[0.06] dark:border-white/[0.08] pb-5">
        <div className="flex items-center gap-2.5 mb-1">
          <div className="w-8 h-8 rounded-lg bg-ios-blue/15 border border-ios-blue/30 flex items-center justify-center text-ios-blue">
            <UserCheck className="w-4 h-4" />
          </div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">
            Rescue Operator Profile
          </h1>
        </div>
        <p className="text-xs text-slate-500 dark:text-ios-secondary">
          Station credentials and operational clearance details
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <GlassCard title="Station Assignment">
          <div className="space-y-3 text-xs">
            <div className="flex justify-between py-2 border-b border-black/[0.05] dark:border-white/[0.06]">
              <span className="text-slate-500">Operator Name</span>
              <span className="font-semibold">{profile?.full_name || 'Rescue Operator'}</span>
            </div>
            <div className="flex justify-between py-2 border-b border-black/[0.05] dark:border-white/[0.06]">
              <span className="text-slate-500">Official Email</span>
              <span className="font-mono">{profile?.email || user?.email}</span>
            </div>
            <div className="flex justify-between py-2 border-b border-black/[0.05] dark:border-white/[0.06]">
              <span className="text-slate-500">Employee ID</span>
              <span className="font-mono font-bold text-ios-blue">{employeeId || 'RES-001'}</span>
            </div>
            <div className="flex justify-between py-2 border-b border-black/[0.05] dark:border-white/[0.06]">
              <span className="text-slate-500">Field Clearance</span>
              <span className="font-semibold">{operatorRole || 'DISPATCHER'}</span>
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

        <GlassCard title="Change Account Password" headerAction={<KeyRound className="w-4 h-4 text-ios-blue" />}>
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
              className="w-full px-3.5 py-2.5 rounded-[12px] border border-black/[0.08] dark:border-white/[0.1] bg-slate-50 dark:bg-black/40"
            />
            <button
              type="submit"
              className="px-4 py-2.5 rounded-[12px] bg-ios-blue text-white font-semibold"
            >
              Update Password
            </button>
          </form>
        </GlassCard>
      </div>
    </div>
  );
};
