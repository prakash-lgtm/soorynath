import React from 'react';
import {
  AlertOctagon,
  Activity,
  CheckCircle2,
  Shield,
  Radio,
  Clock,
} from 'lucide-react';
import { useEmergencies } from '../../context/EmergencyContext';

export const KpiGrid: React.FC = () => {
  const { kpis, loraStatus } = useEmergencies();
  const totalDiscoveredNodes = loraStatus.nodes.length;

  const cards = [
    {
      label: 'Active SOS Alerts',
      value: kpis.activeEmergencies,
      sub: kpis.activeEmergencies > 0 ? 'Immediate operator attention' : 'All alerts handled',
      icon: AlertOctagon,
      accent: 'text-[#FF5500] bg-[#FF5500]/15 border-[#FF5500]/35',
      highlight: kpis.activeEmergencies > 0,
    },
    {
      label: 'Total Recorded',
      value: kpis.totalEmergencies,
      sub: 'All incoming incidents',
      icon: Activity,
      accent: 'text-sky-600 dark:text-[#22D3EE] bg-cyan-500/15 border-cyan-500/30',
      highlight: false,
    },
    {
      label: 'Resolved Incidents',
      value: kpis.resolvedEmergencies,
      sub: 'Successfully closed',
      icon: CheckCircle2,
      accent: 'text-ios-green bg-ios-green/15 border-ios-green/30',
      highlight: false,
    },
    {
      label: 'Rescue Units',
      value: kpis.availableRescueTeams,
      sub: 'Registered field teams',
      icon: Shield,
      accent: 'text-amber-500 bg-amber-500/15 border-amber-500/30',
      highlight: false,
    },
    {
      label: 'Active LoRa & Mesh',
      value: kpis.verifiedRelayNodes > 0 ? kpis.verifiedRelayNodes : totalDiscoveredNodes,
      sub:
        totalDiscoveredNodes > 0
          ? `${kpis.verifiedRelayNodes} online • ${totalDiscoveredNodes} discovered`
          : 'Awaiting LoRa / BLE beacons',
      icon: Radio,
      accent: 'text-[#22D3EE] bg-cyan-500/15 border-cyan-400/35',
      highlight: false,
    },
    {
      label: 'Avg Acknowledge Time',
      value: `${kpis.averageResponseTimeMinutes}m`,
      sub: 'Alert to operator ack',
      icon: Clock,
      accent: 'text-[#FF5500] bg-[#FF5500]/15 border-[#FF5500]/30',
      highlight: false,
    },
  ];

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
      {cards.map((card) => {
        const Icon = card.icon;
        return (
          <div
            key={card.label}
            className={`glass-panel glass-panel-hover rounded-[20px] p-4 flex flex-col justify-between transition-all ${
              card.highlight
                ? 'ring-1 ring-[#FF5500]/60 shadow-[0_0_26px_rgba(255,85,0,0.22)]'
                : ''
            }`}
          >
            <div className="flex items-center justify-between gap-2 mb-3">
              <span className="text-[11px] font-semibold text-slate-500 dark:text-ios-secondary uppercase tracking-wider">
                {card.label}
              </span>
              <div
                className={`w-8 h-8 rounded-xl border flex items-center justify-center ${card.accent}`}
              >
                <Icon className="w-4 h-4" />
              </div>
            </div>
            <div>
              <p className="text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight tabular-nums">
                {card.value}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-ios-secondary mt-0.5 truncate">
                {card.sub}
              </p>
            </div>
          </div>
        );
      })}
    </div>
  );
};
