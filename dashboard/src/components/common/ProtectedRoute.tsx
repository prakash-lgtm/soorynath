import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { ShieldAlert } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import type { SystemRole } from '../../types';

interface ProtectedRouteProps {
  allowedRoles: SystemRole[];
  children: React.ReactNode;
}

/**
 * Guards workspace routes by verifying authenticated session and authorized SystemRole.
 */
export const ProtectedRoute: React.FC<ProtectedRouteProps> = ({ allowedRoles, children }) => {
  const { user, systemRole, isOnApprovedLeave, isLoading, error } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return (
      <div className="min-h-screen bg-[#f2f2f7] dark:bg-[#070d1a] flex items-center justify-center p-6">
        <div className="glass-panel rounded-[24px] p-8 flex flex-col items-center gap-4 max-w-sm w-full text-center">
          <div className="w-10 h-10 border-4 border-cyan-400/25 border-t-cyan-400 rounded-full animate-spin" />
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-white tracking-tight">
              Verifying Security Clearance
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-300 mt-1">
              Authenticating Supabase session and RBAC permissions...
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  if (!systemRole) {
    return (
      <div className="min-h-screen bg-[#f2f2f7] dark:bg-[#070d1a] flex items-center justify-center p-6">
        <div className="glass-panel rounded-[24px] p-8 max-w-md w-full text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-ios-red/15 border border-ios-red/30 text-ios-red flex items-center justify-center mx-auto">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            Clearance Verification Pending
          </h2>
          <p className="text-xs text-slate-600 dark:text-ios-secondary">
            {error || 'No active command role could be confirmed for this account.'}
          </p>
          <Navigate to="/login" replace />
        </div>
      </div>
    );
  }

  if (!allowedRoles.includes(systemRole)) {
    const fallbackRoute =
      systemRole === 'SUPER_ADMIN'
        ? '/admin'
        : systemRole === 'DEPARTMENT'
        ? '/department'
        : '/operator';
    return <Navigate to={fallbackRoute} replace />;
  }

  if (
    systemRole === 'RESCUE_OPERATOR' &&
    isOnApprovedLeave &&
    location.pathname !== '/operator/leave-status'
  ) {
    return <Navigate to="/operator/leave-status" replace />;
  }

  return <>{children}</>;
};
