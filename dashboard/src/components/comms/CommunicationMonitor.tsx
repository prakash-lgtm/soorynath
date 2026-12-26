import React from 'react';
import { Wifi, Bluetooth, Radio, Cpu, ArrowRight } from 'lucide-react';
import { useEmergencies } from '../../context/EmergencyContext';
import { GlassCard } from '../common/GlassCard';
import { EmergencyStatusBadge } from '../common/StatusBadge';

export const CommunicationMonitor: React.FC = () => {
  const { emergencies, loraStatus } = useEmergencies();

  const countByMethod = {
    INTERNET: emergencies.filter((e) => e.communication_method === 'INTERNET').length,
    BLUETOOTH_LORA: emergencies.filter((e) => e.communication_method === 'BLUETOOTH_LORA').length,
    LORA_RELAY: emergencies.filter((e) => e.communication_method === 'LORA_RELAY').length,
    HYBRID: emergencies.filter((e) => e.communication_method === 'HYBRID').length,
  };

  const channels = [
    {
      label: 'Cellular / Wi-Fi Direct',
      code: 'INTERNET',
      count: countByMethod.INTERNET,
      icon: Wifi,
      badge: 'Primary IP Uplink',
      color: 'text-ios-blue bg-ios-blue/15 border-ios-blue/30',
    },
    {
      label: 'BLE → ESP32 LoRa',
      code: 'BLUETOOTH_LORA',
      count: countByMethod.BLUETOOTH_LORA,
      icon: Bluetooth,
      badge: 'Offline Hardware Bridge',
      color: 'text-ios-cyan bg-ios-cyan/15 border-ios-cyan/30',
    },
    {
      label: 'Multi-Hop LoRa Relay',
      code: 'LORA_RELAY',
      count: countByMethod.LORA_RELAY,
      icon: Radio,
      badge: '433/868 MHz Mesh',
      color: 'text-ios-green bg-ios-green/15 border-ios-green/30',
    },
    {
      label: 'Hybrid Mesh Failover',
      code: 'HYBRID',
      count: countByMethod.HYBRID,
      icon: Cpu,
      badge: 'Automatic Failover',
      color: 'text-ios-purple bg-ios-purple/15 border-ios-purple/30',
    },
  ];

  return (
    <div className="space-y-6 pb-10">
      <div className="glass-panel rounded-[22px] p-5 border border-black/[0.06] dark:border-cyan-400/15">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-cyan-500/15 border border-cyan-500/35 flex items-center justify-center text-[#22D3EE]">
            <Cpu className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-extrabold text-slate-900 dark:text-white tracking-tight">
              Multi-Channel Communication Monitor
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-300">
              Live breakdown of Internet, BLE-to-LoRa, Peer Relay, and Gateway ingest pathways
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {channels.map((ch) => {
          const Icon = ch.icon;
          return (
            <div key={ch.code} className="glass-panel rounded-[20px] p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div className={`w-9 h-9 rounded-xl border flex items-center justify-center ${ch.color}`}>
                  <Icon className="w-4 h-4" />
                </div>
                <span className="text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-ios-secondary">
                  {ch.badge}
                </span>
              </div>
              <div>
                <p className="text-2xl font-extrabold text-slate-900 dark:text-white">{ch.count}</p>
                <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">{ch.label}</p>
              </div>
            </div>
          );
        })}
      </div>

      <GlassCard
        title="Recent Multi-Hop Paths"
        subtitle="Latest emergency packets and their LoRa relay hop chains"
        badge={
          <span className="px-3 py-1 rounded-full text-[11px] font-semibold bg-ios-blue/15 text-ios-blue">
            {loraStatus.totalPackets} RF Logs
          </span>
        }
      >
        <div className="space-y-2.5 text-xs">
          {emergencies.slice(0, 10).map((em) => (
            <div
              key={em.id}
              className="p-3.5 rounded-[14px] bg-slate-100/80 dark:bg-white/[0.04] border border-black/[0.05] dark:border-white/[0.07] flex flex-wrap items-center justify-between gap-3"
            >
              <div className="flex items-center gap-3">
                <span className="font-mono font-bold text-slate-900 dark:text-white">
                  {em.emergency_code}
                </span>
                <EmergencyStatusBadge status={em.status} size="sm" />
              </div>

              <div className="flex items-center gap-2 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                <span>{em.communication_method}</span>
                <ArrowRight className="w-3.5 h-3.5 text-ios-blue" />
                <span>
                  {em.relay_path && em.relay_path.length > 0
                    ? em.relay_path.join(' -> ')
                    : `Hops: ${em.hop_count ?? 0}`}
                </span>
              </div>

              <span className="text-[11px] text-slate-500 dark:text-ios-secondary">
                {new Date(em.created_at).toLocaleString()}
              </span>
            </div>
          ))}
        </div>
      </GlassCard>
    </div>
  );
};
