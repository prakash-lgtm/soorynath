import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Radio } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useEmergencies } from '../../context/EmergencyContext';
import { KpiGrid } from '../../components/dashboard/KpiGrid';
import { RecentSosTable } from '../../components/dashboard/RecentSosTable';
import { SystemActivityTimeline } from '../../components/dashboard/SystemActivityTimeline';
import { EmergencyDetailDrawer } from '../../components/emergencies/EmergencyDetailDrawer';

export const OperatorDashboardPage: React.FC = () => {
  const { employeeId, operatorRole } = useAuth();
  const { selectedEmergency, setSelectedEmergency } = useEmergencies();
  const navigate = useNavigate();

  return (
    <div className="space-y-6 pb-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-black/[0.06] dark:border-white/[0.08] pb-5">
        <div>
          <div className="flex items-center gap-2.5 mb-1">
            <div className="w-8 h-8 rounded-lg bg-ios-blue/15 border border-ios-blue/30 flex items-center justify-center text-ios-blue">
              <Radio className="w-4 h-4" />
            </div>
            <h1 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">
              Station: {employeeId || 'Active'}
            </h1>
          </div>
          <p className="text-xs text-slate-500 dark:text-ios-secondary">
            Field Rescue Operator Station • Role: {operatorRole || 'DISPATCHER'}
          </p>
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
