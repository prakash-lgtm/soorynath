import React from 'react';
import { MapPin, ChevronRight, Phone } from 'lucide-react';
import { EmergencyStatusBadge, EmergencyTypeBadge } from '../common/StatusBadge';
import { formatCoordinate } from '../../utils/coordinateUtils';
import { formatRelativeTime } from '../../utils/dateUtils';
import type { Emergency } from '../../types';

interface EmergencyTableProps {
  emergencies: Emergency[];
  onSelectEmergency: (emergency: Emergency) => void;
  selectedId?: string;
}

export const EmergencyTable: React.FC<EmergencyTableProps> = ({
  emergencies,
  onSelectEmergency,
  selectedId,
}) => {
  return (
    <div className="glass-panel rounded-[22px] overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-black/[0.06] dark:border-white/[0.08] bg-slate-50/70 dark:bg-white/[0.03] text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-ios-secondary">
              <th className="py-3 px-4">Incident Code</th>
              <th className="py-3 px-4">Category</th>
              <th className="py-3 px-4">Status</th>
              <th className="py-3 px-4">Sender</th>
              <th className="py-3 px-4">Location Fix</th>
              <th className="py-3 px-4">Link / Hops</th>
              <th className="py-3 px-4">Reported</th>
              <th className="py-3 px-4 text-right">Dispatch</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-black/[0.05] dark:divide-white/[0.06] text-xs">
            {emergencies.map((em) => {
              const isSelected = selectedId === em.id;
              return (
                <tr
                  key={em.id}
                  onClick={() => onSelectEmergency(em)}
                  className={`cursor-pointer transition-colors ${
                    isSelected
                      ? 'bg-ios-blue/10 dark:bg-ios-blue/15'
                      : 'hover:bg-black/[0.025] dark:hover:bg-white/[0.04]'
                  }`}
                >
                  <td className="py-3.5 px-4 font-mono font-bold text-slate-900 dark:text-white whitespace-nowrap">
                    {em.emergency_code}
                    {em.is_guest && (
                      <span className="ml-2 px-1.5 py-0.5 rounded bg-slate-200 dark:bg-white/10 text-[9px] font-semibold uppercase">
                        Guest
                      </span>
                    )}
                  </td>
                  <td className="py-3.5 px-4">
                    <EmergencyTypeBadge type={em.emergency_type} />
                  </td>
                  <td className="py-3.5 px-4">
                    <EmergencyStatusBadge status={em.status} size="sm" />
                  </td>
                  <td className="py-3.5 px-4">
                    <div className="font-semibold text-slate-800 dark:text-white">
                      {em.sender_name || 'Anonymous Citizen'}
                    </div>
                    {em.sender_phone && (
                      <div className="flex items-center gap-1 text-[11px] text-slate-500 dark:text-ios-secondary">
                        <Phone className="w-3 h-3" />
                        <span>{em.sender_phone}</span>
                      </div>
                    )}
                  </td>
                  <td className="py-3.5 px-4 font-mono text-[11px] text-slate-600 dark:text-slate-300 whitespace-nowrap">
                    {formatCoordinate(em.latitude, em.longitude) !== '—' ? (
                      <div>
                        <div className="inline-flex items-center gap-1">
                          <MapPin className="w-3.5 h-3.5 text-ios-red" />
                          <span>{formatCoordinate(em.latitude, em.longitude)}</span>
                        </div>
                        {em.accuracy_meters ? (
                          <div className="text-[10px] text-slate-400 ml-4">
                            ±{Math.round(em.accuracy_meters)}m
                          </div>
                        ) : null}
                      </div>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full bg-ios-orange/15 text-ios-orange text-[10px] font-sans font-semibold">
                        No GPS Fix
                      </span>
                    )}
                  </td>
                  <td className="py-3.5 px-4 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                    <div>{em.communication_method}</div>
                    <div className="text-[10px] text-slate-400">
                      Hops: {em.hop_count ?? 0}
                      {em.assigned_team?.team_name ? ` • ${em.assigned_team.team_name}` : ''}
                    </div>
                  </td>
                  <td className="py-3.5 px-4 text-[11px] text-slate-500 dark:text-ios-secondary whitespace-nowrap">
                    {formatRelativeTime(em.created_at)}
                  </td>
                  <td className="py-3.5 px-4 text-right">
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-ios-blue text-white text-[11px] font-semibold hover:bg-ios-blue/90 transition-all"
                    >
                      <span>Manage</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
