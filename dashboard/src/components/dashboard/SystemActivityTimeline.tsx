import React from 'react';
import { Radio, AlertCircle, CheckCircle2, Truck } from 'lucide-react';
import { useEmergencies } from '../../context/EmergencyContext';
import { formatRelativeTime } from '../../utils/dateUtils';

export const SystemActivityTimeline: React.FC = () => {
  const { emergencies, loraStatus } = useEmergencies();

  const events = [
    ...emergencies.slice(0, 6).map((em) => ({
      id: `em-${em.id}`,
      title: `${em.emergency_code} • ${em.emergency_type.replace('_', ' ')}`,
      subtitle: `${em.status} via ${em.communication_method}`,
      timestamp: em.updated_at || em.created_at,
      kind:
        em.status === 'RESOLVED'
          ? ('resolved' as const)
          : em.status === 'IN_ACTION'
          ? ('dispatch' as const)
          : ('alert' as const),
    })),
    ...loraStatus.recentLogs.slice(0, 4).map((log) => ({
      id: `rf-${log.id}`,
      title: `Gateway Packet • ${log.node_id}`,
      subtitle: `RSSI ${log.rssi ?? '—'} dBm • Hop ${log.hop_number}`,
      timestamp: log.received_at,
      kind: 'rf' as const,
    })),
  ]
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
    .slice(0, 7);

  return (
    <div className="glass-panel rounded-[22px] p-5">
      <h3 className="text-sm font-bold text-slate-900 dark:text-white tracking-tight">
        Operational Activity Feed
      </h3>
      <p className="text-[11px] text-slate-500 dark:text-ios-secondary mb-4">
        Combined incident updates & LoRa gateway receipts
      </p>

      {events.length === 0 ? (
        <div className="py-10 text-center text-xs text-slate-500 dark:text-ios-secondary">
          No telemetry activity logged yet.
        </div>
      ) : (
        <div className="space-y-3">
          {events.map((ev) => {
            const Icon =
              ev.kind === 'resolved'
                ? CheckCircle2
                : ev.kind === 'dispatch'
                ? Truck
                : ev.kind === 'rf'
                ? Radio
                : AlertCircle;
            const colorClass =
              ev.kind === 'resolved'
                ? 'bg-ios-green/15 text-ios-green'
                : ev.kind === 'dispatch'
                ? 'bg-ios-blue/15 text-ios-blue'
                : ev.kind === 'rf'
                ? 'bg-ios-purple/15 text-ios-purple'
                : 'bg-ios-red/15 text-ios-red';

            return (
              <div
                key={ev.id}
                className="flex items-start gap-3 p-2.5 rounded-[14px] bg-slate-100/70 dark:bg-white/[0.03] border border-black/[0.04] dark:border-white/[0.06]"
              >
                <div className={`w-7 h-7 rounded-xl flex items-center justify-center shrink-0 ${colorClass}`}>
                  <Icon className="w-3.5 h-3.5" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                    {ev.title}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-ios-secondary truncate">
                    {ev.subtitle}
                  </p>
                </div>
                <span className="text-[10px] text-slate-400 dark:text-ios-tertiary whitespace-nowrap">
                  {formatRelativeTime(ev.timestamp)}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
