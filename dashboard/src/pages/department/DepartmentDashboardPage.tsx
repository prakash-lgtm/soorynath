import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Users, CalendarClock, CheckCircle2, Clock } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useEmergencies } from '../../context/EmergencyContext';
import { OperatorService } from '../../services/operatorService';
import { LeaveService } from '../../services/leaveService';
import { SorynthLogo } from '../../components/common/SorynthLogo';
import { GlassCard } from '../../components/common/GlassCard';
import { getOperatorEffectiveAvailability } from '../../utils/dispatchAvailability';
import type { LeaveRequest, UserProfile } from '../../types';

export const DepartmentDashboardPage: React.FC = () => {
  const { departmentId, departmentName, departmentCode } = useAuth();
  const { emergencies } = useEmergencies();
  const navigate = useNavigate();

  const [operators, setOperators] = useState<UserProfile[]>([]);
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      try {
        const [ops, lvs] = await Promise.all([
          OperatorService.getOperators(),
          LeaveService.getLeaveRequests(),
        ]);
        setOperators(
          ops.filter((o) => o.department_id === departmentId && o.system_role === 'RESCUE_OPERATOR')
        );
        setLeaves(lvs);
      } finally {
        setLoading(false);
      }
    };
    void load();
  }, [departmentId]);

  const availableOps = operators.filter(
    (o) => getOperatorEffectiveAvailability(o, emergencies).status === 'AVAILABLE'
  );
  const onMissionOps = operators.filter(
    (o) => getOperatorEffectiveAvailability(o, emergencies).status === 'ON_MISSION'
  );
  const onLeaveOps = operators.filter((o) => o.availability_status === 'ON_LEAVE');
  const pendingLeaves = leaves.filter((l) =>
    ['PENDING', 'CANCELLATION_PENDING', 'EARLY_RETURN_PENDING'].includes(l.status)
  );

  return (
    <div className="space-y-6">
      <div className="glass-panel rounded-[22px] p-5 flex flex-wrap items-center justify-between gap-4 border border-black/[0.06] dark:border-cyan-400/15">
        <div className="flex items-center gap-3.5">
          <SorynthLogo size="md" />
          <div>
            <h1 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              {departmentName || 'Department'} Command Portal
            </h1>
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-sky-600 dark:text-[#48cae4] mt-0.5">
              SIGNAL BEYOND BOUNDARIES • {departmentCode || 'DEPARTMENT'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => navigate('/department/operators')}
            className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-[#102438] dark:border dark:border-cyan-400/20 text-xs font-semibold text-slate-800 dark:text-white"
          >
            Manage Operators
          </button>
          <button
            type="button"
            onClick={() => navigate('/department/leaves')}
            className="px-3.5 py-2 rounded-xl bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 text-xs font-semibold"
          >
            Review Leaves ({pendingLeaves.length})
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="glass-panel rounded-[20px] p-4">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-semibold uppercase text-slate-500">Total Operators</span>
            <Users className="w-4 h-4 text-cyan-400" />
          </div>
          <p className="text-2xl font-extrabold text-slate-900 dark:text-white tabular-nums">
            {loading ? '—' : operators.length}
          </p>
        </div>
        <div className="glass-panel rounded-[20px] p-4">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-semibold uppercase text-slate-500">Available Now</span>
            <CheckCircle2 className="w-4 h-4 text-ios-green" />
          </div>
          <p className="text-2xl font-extrabold text-ios-green tabular-nums">
            {loading ? '—' : availableOps.length}
          </p>
        </div>
        <div className="glass-panel rounded-[20px] p-4">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-semibold uppercase text-slate-500">On Leave</span>
            <Clock className="w-4 h-4 text-amber-400" />
          </div>
          <p className="text-2xl font-extrabold text-amber-400 tabular-nums">
            {loading ? '—' : onLeaveOps.length}
          </p>
        </div>
        <div className="glass-panel rounded-[20px] p-4">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] font-semibold uppercase text-slate-500">Pending Reviews</span>
            <CalendarClock className="w-4 h-4 text-ios-orange" />
          </div>
          <p className="text-2xl font-extrabold text-ios-orange tabular-nums">
            {loading ? '—' : pendingLeaves.length}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <GlassCard title="Available Operators" subtitle="Ready for dispatch in this department">
          <div className="space-y-2">
            {availableOps.map((op) => (
              <div
                key={op.id}
                className="p-3 rounded-xl bg-slate-100/70 dark:bg-[#0b132b]/70 flex items-center justify-between text-xs"
              >
                <div>
                  <p className="font-semibold text-slate-900 dark:text-white">{op.full_name}</p>
                  <p className="text-[11px] font-mono text-slate-500">{op.employee_id} • {op.rescue_role}</p>
                </div>
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-ios-green/15 text-ios-green border border-ios-green/30">
                  AVAILABLE
                </span>
              </div>
            ))}
            {availableOps.length === 0 && (
              <p className="text-xs text-slate-500 py-4 text-center">No available operators.</p>
            )}
          </div>
        </GlassCard>

        <GlassCard title="On Mission & Leave Status" subtitle="Operators busy on active SOS or on approved leave">
          <div className="space-y-2">
            {onMissionOps.map((op) => {
              const { activeMission } = getOperatorEffectiveAvailability(op, emergencies);
              return (
                <div
                  key={op.id}
                  className="p-3 rounded-xl bg-slate-100/70 dark:bg-[#0b132b]/70 flex items-center justify-between text-xs border border-[#FF5500]/25"
                >
                  <div>
                    <p className="font-semibold text-slate-900 dark:text-white">{op.full_name}</p>
                    <p className="text-[11px] font-mono text-slate-500">
                      {op.employee_id} • Assigned: {activeMission?.emergency_code || 'SOS'}
                    </p>
                  </div>
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-[#FF5500]/15 text-[#FF5500] border border-[#FF5500]/35">
                    ON_MISSION
                  </span>
                </div>
              );
            })}
            {onLeaveOps.map((op) => (
              <div
                key={op.id}
                className="p-3 rounded-xl bg-slate-100/70 dark:bg-[#0b132b]/70 flex items-center justify-between text-xs"
              >
                <div>
                  <p className="font-semibold text-slate-900 dark:text-white">{op.full_name}</p>
                  <p className="text-[11px] font-mono text-slate-500">{op.employee_id} • {op.rescue_role}</p>
                </div>
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-400 border border-amber-500/30">
                  ON_LEAVE
                </span>
              </div>
            ))}
            {onMissionOps.length === 0 && onLeaveOps.length === 0 && (
              <p className="text-xs text-slate-500 py-4 text-center">No operators currently on mission or leave.</p>
            )}
          </div>
        </GlassCard>
      </div>
    </div>
  );
};
