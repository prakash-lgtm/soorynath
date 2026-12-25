import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useEmergencies } from '../../context/EmergencyContext';
import { KpiGrid } from '../../components/dashboard/KpiGrid';
import { RecentSosTable } from '../../components/dashboard/RecentSosTable';
import { SystemActivityTimeline } from '../../components/dashboard/SystemActivityTimeline';
import { EmergencyDetailDrawer } from '../../components/emergencies/EmergencyDetailDrawer';
import { SorynthLogo } from '../../components/common/SorynthLogo';

export const OperatorDashboardPage: React.FC = () => {
  const { employeeId, operatorRole } = useAuth();
  const { selectedEmergency, setSelectedEmergency } = useEmergencies();
  const navigate = useNavigate();

  return (
    <div className="space-y-6 pb-8">
      <div className="glass-panel rounded-[22px] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border border-black/[0.06] dark:border-cyan-400/15">
        <div className="flex items-center gap-3.5">
          <SorynthLogo size="md" />
          <div>
            <h1 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              SORYNTH Station: {employeeId || 'Active'}
            </h1>
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-sky-600 dark:text-[#48cae4] mt-0.5">
              SIGNAL BEYOND BOUNDARIES
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-300 mt-0.5">
              Field Rescue Operator Station • Role: {operatorRole || 'DISPATCHER'}
            </p>
          </div>
        </div>
      </div>

      <KpiGrid />

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <div className="xl:col-span-2">
          <RecentSosTable onSelectEmergency={setSelectedEmergency} />
        </div>
        <div>
          <SystemActivityTimeline />
        </div>
      </div>

      <EmergencyDetailDrawer
        emergency={selectedEmergency}
        onClose={() => setSelectedEmergency(null)}
        onViewOnMap={(em) => {
          setSelectedEmergency(em);
          navigate('/operator/map');
        }}
      />
    </div>
  );
};
