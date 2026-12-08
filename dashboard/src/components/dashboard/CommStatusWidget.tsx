import React from 'react';
import { Radio, Wifi, Signal, Smartphone, Server } from 'lucide-react';
import { useEmergencies } from '../../context/EmergencyContext';
import { formatRelativeTime } from '../../utils/dateUtils';

function classifyMeshNodeRole(nodeId: string, isGateway: boolean): {
  label: string;
  tone: string;
} {
  const upper = nodeId.toUpperCase();
  if (isGateway || upper.startsWith('GW_') || upper.includes('GATEWAY') || upper.includes('SORYNTH-GW')) {
    return {
      label: 'LoRa Gateway',
      tone: 'bg-ios-purple/15 text-ios-purple border-ios-purple/30',
    };
  }
  if (upper.startsWith('PH_') || upper.includes('SORYNTH-PH')) {
    return {
      label: 'Phone BLE Mesh',
      tone: 'bg-ios-cyan/15 text-ios-cyan border-ios-cyan/30',
    };
  }
  if (upper.startsWith('RL_') || upper.includes('RELAY')) {
    return {
      label: 'LoRa Repeater',
      tone: 'bg-ios-orange/15 text-ios-orange border-ios-orange/30',
    };
  }
  return {
    label: 'LoRa Field Node',
    tone: 'bg-ios-blue/15 text-ios-blue border-ios-blue/30',
  };
}

export const CommStatusWidget: React.FC = () => {
  const { loraStatus, emergencies } = useEmergencies();

  const internetCount = emergencies.filter((e) => e.communication_method === 'INTERNET').length;
  const bleLoraCount = emergencies.filter((e) => e.communication_method === 'BLUETOOTH_LORA').length;
  const loraRelayCount = emergencies.filter((e) => e.communication_method === 'LORA_RELAY').length;

  return (
    <div className="glass-panel rounded-[22px] p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-white tracking-tight">
            LoRa Gateway & Phone BLE Mesh Health
          </h3>
          <p className="text-[11px] text-slate-500 dark:text-ios-secondary">
            433 MHz SF12 Long-Range RF + Phone-to-Phone BLE Store-Carry-Forward Nodes
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="px-2.5 py-1 rounded-full text-[10px] font-mono font-semibold bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-slate-300 border border-black/[0.05] dark:border-white/[0.08]">
            433 MHz SF12
          </span>
          <span
            className={`px-3 py-1 rounded-full text-[11px] font-semibold border ${
              loraStatus.gatewayConnected
                ? 'bg-ios-green/15 text-ios-green border-ios-green/30'
                : loraStatus.nodes.length > 0
                ? 'bg-ios-blue/15 text-ios-blue border-ios-blue/30'
                : 'bg-ios-orange/15 text-ios-orange border-ios-orange/30'
            }`}
          >
            {loraStatus.gatewayConnected
              ? 'Gateway Online'
              : loraStatus.nodes.length > 0
              ? 'Mesh Standby'
              : 'Awaiting RF / BLE Packet'}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
        <div className="p-3 rounded-[14px] bg-slate-100/80 dark:bg-white/[0.04] border border-black/[0.05] dark:border-white/[0.07]">
          <Wifi className="w-4 h-4 text-ios-blue mx-auto mb-1" />
          <p className="text-lg font-extrabold text-slate-900 dark:text-white tabular-nums">
            {loraStatus.activeNodesCount}
            <span className="text-xs font-medium text-slate-400"> / {loraStatus.nodes.length}</span>
          </p>
          <p className="text-[10px] text-slate-500 dark:text-ios-secondary uppercase tracking-wider">
            Active / Total Nodes
          </p>
        </div>

        <div className="p-3 rounded-[14px] bg-slate-100/80 dark:bg-white/[0.04] border border-black/[0.05] dark:border-white/[0.07]">
          <Radio className="w-4 h-4 text-ios-purple mx-auto mb-1" />
          <p className="text-lg font-extrabold text-slate-900 dark:text-white tabular-nums">
            {loraStatus.totalPackets}
          </p>
          <p className="text-[10px] text-slate-500 dark:text-ios-secondary uppercase tracking-wider">
            Mesh / RF Packets
          </p>
        </div>

        <div className="p-3 rounded-[14px] bg-slate-100/80 dark:bg-white/[0.04] border border-black/[0.05] dark:border-white/[0.07]">
          <Signal className="w-4 h-4 text-ios-green mx-auto mb-1" />
          <p className="text-lg font-extrabold text-slate-900 dark:text-white tabular-nums">
            {loraStatus.averageRssi !== null ? `${loraStatus.averageRssi} dBm` : '—'}
          </p>
          <p className="text-[10px] text-slate-500 dark:text-ios-secondary uppercase tracking-wider">
            Avg LoRa RSSI
          </p>
        </div>

        <div className="p-3 rounded-[14px] bg-slate-100/80 dark:bg-white/[0.04] border border-black/[0.05] dark:border-white/[0.07]">
          <Smartphone className="w-4 h-4 text-ios-cyan mx-auto mb-1" />
          <p className="text-lg font-extrabold text-slate-900 dark:text-white tabular-nums">
            {bleLoraCount + loraRelayCount}
            <span className="text-xs font-medium text-slate-400"> / {internetCount} IP</span>
          </p>
          <p className="text-[10px] text-slate-500 dark:text-ios-secondary uppercase tracking-wider">
            Mesh vs Direct
          </p>
        </div>
      </div>

      {/* Live Discovered Node Roster */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-ios-secondary">
          <span>Active LoRa & BLE Relay Nodes</span>
          <span>{loraStatus.nodes.length} Detected</span>
        </div>

        {loraStatus.nodes.length === 0 ? (
          <div className="py-5 text-center rounded-[14px] bg-slate-100/60 dark:bg-white/[0.02] border border-dashed border-black/[0.08] dark:border-white/[0.08] text-xs text-slate-500 dark:text-ios-secondary">
            No LoRa hardware or Phone-to-Phone BLE mesh relays logged yet.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {loraStatus.nodes.slice(0, 6).map((node) => {
              const role = classifyMeshNodeRole(node.nodeId, Boolean(node.isGateway));
              return (
                <div
                  key={node.nodeId}
                  className="p-3 rounded-[14px] bg-slate-100/80 dark:bg-white/[0.04] border border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          node.status === 'ONLINE' ? 'bg-ios-green animate-pulse' : 'bg-slate-400'
                        }`}
                      />
                      <span className="font-mono text-xs font-bold text-slate-900 dark:text-white truncate">
                        {node.nodeId}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 mt-1">
                      <span className={`px-2 py-0.5 rounded-full text-[9px] font-bold border ${role.tone}`}>
                        {role.label}
                      </span>
                      <span className="text-[10px] text-slate-500 dark:text-ios-secondary">
                        {formatRelativeTime(node.lastSeen)}
                      </span>
                    </div>
                  </div>
                  <div className="text-right font-mono text-[10px] shrink-0 text-slate-600 dark:text-slate-300">
                    <div className="font-bold flex items-center justify-end gap-1">
                      <Server className="w-3 h-3 text-slate-400" />
                      {node.totalPackets} pkt
                    </div>
                    <div className="text-slate-400">
                      {node.avgRssi !== 0 ? `${node.avgRssi} dBm` : `${node.hopCount} hop`}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
