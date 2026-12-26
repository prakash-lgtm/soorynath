import React from 'react';
import { ChevronRight, Radio } from 'lucide-react';
import { useEmergencies } from '../../context/EmergencyContext';
import { EmergencyStatusBadge, EmergencyTypeBadge } from '../common/StatusBadge';
import { formatCoordinate } from '../../utils/coordinateUtils';
import { formatRelativeTime } from '../../utils/dateUtils';
import type { Emergency } from '../../types';

interface RecentSosTableProps {
  onSelectEmergency: (emergency: Emergency) => void;
}

export const RecentSosTable: React.FC<RecentSosTableProps> = ({ onSelectEmergency }) => {
  const { emergencies, isLoading } = useEmergencies();
  const recent = emergencies.slice(0, 8);

  return (
    <div className="glass-panel rounded-[22px] p-5">
      <div className="flex items-center justify-between mb-4">
        <div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-white tracking-tight">
            Latest SOS Dispatches
          </h3>
          <p className="text-[11px] text-slate-500 dark:text-ios-secondary">
            Real-time incident stream ordered by newest report
          </p>
        </div>
        <span className="px-3 py-1 rounded-full text-[11px] font-bold bg-[#FF5500]/15 text-[#FF5500] border border-[#FF5500]/30">
          {emergencies.length} Total
        </span>
      </div>

      {isLoading ? (
        <div className="py-12 text-center text-xs text-slate-500 dark:text-ios-secondary">
          Loading live emergency stream...
        </div>
      ) : recent.length === 0 ? (
        <div className="py-12 text-center space-y-2">
          <Radio className="w-7 h-7 text-slate-400 mx-auto" />
          <p className="text-xs font-medium text-slate-500 dark:text-ios-secondary">
            No SOS incidents recorded yet. Waiting for incoming beacons.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-black/[0.06] dark:border-cyan-400/12 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-300">
                <th className="py-2.5 pr-3">Code</th>
                <th className="py-2.5 px-3">Type</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3">Sender / Coords</th>
                <th className="py-2.5 px-3">Channel</th>
                <th className="py-2.5 px-3">Reported</th>
                <th className="py-2.5 pl-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/[0.04] dark:divide-white/[0.06] text-xs">
              {recent.map((em) => (
                <tr
                  key={em.id}
                  onClick={() => onSelectEmergency(em)}
                  className="hover:bg-black/[0.025] dark:hover:bg-white/[0.04] cursor-pointer transition-colors"
                >
                  <td className="py-3 pr-3 font-mono font-bold text-slate-900 dark:text-white whitespace-nowrap">
                    {em.emergency_code}
                  </td>
                  <td className="py-3 px-3">
                    <EmergencyTypeBadge type={em.emergency_type} />
                  </td>
                  <td className="py-3 px-3">
                    <EmergencyStatusBadge status={em.status} size="sm" />
                  </td>
                  <td className="py-3 px-3">
                    <div className="font-semibold text-slate-800 dark:text-slate-100">
                      {em.sender_name || (em.is_guest ? 'Guest Citizen' : 'Registered User')}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 dark:text-ios-secondary">
                      {formatCoordinate(em.latitude, em.longitude) !== '—' ? (
                        <span>
                          {formatCoordinate(em.latitude, em.longitude)}
                          {em.accuracy_meters ? ` (±${Math.round(em.accuracy_meters)}m)` : ''}
                        </span>
                      ) : (
                        <span className="text-ios-orange font-sans font-semibold">
                          GPS Fix Unavailable
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="py-3 px-3 text-[11px] font-mono text-slate-600 dark:text-slate-300">
                    <div>
                      {em.communication_method}
                      {em.hop_count > 0 ? ` (${em.hop_count}h)` : ''}
                    </div>
                    {Array.isArray(em.relay_path) && em.relay_path.length > 0 && (
                      <div className="text-[10px] text-ios-cyan truncate max-w-[190px]" title={em.relay_path.join(' -> ')}>
                        {em.relay_path.join(' -> ')}
                      </div>
                    )}
                  </td>
                  <td className="py-3 px-3 text-[11px] text-slate-500 dark:text-ios-secondary whitespace-nowrap">
                    {formatRelativeTime(em.created_at)}
                  </td>
                  <td className="py-3 pl-3 text-right">
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#FF5500]/15 text-[#FF5500] text-[11px] font-bold border border-[#FF5500]/30 hover:bg-[#FF5500] hover:text-white transition-colors"
                    >
                      <span>Inspect</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
