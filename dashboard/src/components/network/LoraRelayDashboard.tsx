import React, { useEffect, useState } from 'react';
import { Radio, Wifi, Signal, Server } from 'lucide-react';
import { useEmergencies } from '../../context/EmergencyContext';
import { LoraService } from '../../services/loraService';
import { GlassCard } from '../common/GlassCard';
import type { LoraGateway } from '../../types';

export const LoraRelayDashboard: React.FC = () => {
  const { loraStatus, emergencies } = useEmergencies();
  const [gateways, setGateways] = useState<LoraGateway[]>([]);

  const meshEmergencies = emergencies.filter(
    (e) =>
      e.communication_method !== 'INTERNET' ||
      (Array.isArray(e.relay_path) && e.relay_path.length > 0)
  );

  const resolveRole = (nodeId: string, isGw?: boolean) => {
    const u = nodeId.toUpperCase();
    if (isGw || u.startsWith('GW_') || u.includes('GATEWAY')) return 'LoRa Gateway';
    if (u.startsWith('PH_') || u.includes('SORYNTH-PH')) return 'Phone BLE Relay';
    if (u.startsWith('RL_') || u.includes('RELAY')) return 'LoRa Repeater';
    return 'LoRa Field Node';
  };

  useEffect(() => {
    LoraService.getRegisteredGateways()
      .then(setGateways)
      .catch(() => setGateways([]));
  }, []);

  return (
    <div className="space-y-6 pb-10">
      <div className="glass-panel rounded-[22px] p-5 border border-black/[0.06] dark:border-cyan-400/15 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-cyan-500/15 border border-cyan-500/35 flex items-center justify-center text-[#22D3EE]">
            <Radio className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-extrabold text-slate-900 dark:text-white tracking-tight">
              LoRa Mesh &amp; Gateway Telemetry
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-300">
              Live status of field ESP32 LoRa nodes, signal-to-noise metrics, and registered gateways
            </p>
          </div>
        </div>

        <span
          className={`px-3.5 py-1.5 rounded-full text-xs font-bold border ${
            loraStatus.gatewayConnected
              ? 'bg-cyan-500/15 text-[#22D3EE] border-cyan-500/35'
              : 'bg-amber-500/15 text-amber-400 border-amber-500/35'
          }`}
        >
          {loraStatus.gatewayConnected
            ? 'Gateway Actively Receiving'
            : 'Awaiting Hardware Packets'}
        </span>
      </div>

      {/* Hardware Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <div className="glass-panel rounded-[18px] p-4">
          <div className="flex items-center justify-between text-slate-500 dark:text-ios-secondary text-[11px] font-semibold uppercase">
            <span>Active Nodes</span>
            <Wifi className="w-4 h-4 text-ios-blue" />
          </div>
          <p className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1">
            {loraStatus.activeNodesCount}
          </p>
        </div>
        <div className="glass-panel rounded-[18px] p-4">
          <div className="flex items-center justify-between text-slate-500 dark:text-ios-secondary text-[11px] font-semibold uppercase">
            <span>Packets Logged</span>
            <Radio className="w-4 h-4 text-ios-purple" />
          </div>
          <p className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1">
            {loraStatus.totalPackets}
          </p>
        </div>
        <div className="glass-panel rounded-[18px] p-4">
          <div className="flex items-center justify-between text-slate-500 dark:text-ios-secondary text-[11px] font-semibold uppercase">
            <span>Average RSSI</span>
            <Signal className="w-4 h-4 text-ios-green" />
          </div>
          <p className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1">
            {loraStatus.averageRssi !== null ? `${loraStatus.averageRssi} dBm` : '—'}
          </p>
        </div>
        <div className="glass-panel rounded-[18px] p-4">
          <div className="flex items-center justify-between text-slate-500 dark:text-ios-secondary text-[11px] font-semibold uppercase">
            <span>Registered Gateways</span>
            <Server className="w-4 h-4 text-ios-cyan" />
          </div>
          <p className="text-2xl font-extrabold text-slate-900 dark:text-white mt-1">
            {gateways.length}
          </p>
        </div>
      </div>

      {/* Active Node Inventory */}
      <GlassCard title="Discovered Hardware Mesh Nodes" subtitle="Derived strictly from authenticated relay_logs telemetry">
        {loraStatus.nodes.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-ios-secondary py-6 text-center">
            No live hardware node heartbeats received yet.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            {loraStatus.nodes.map((node) => (
              <div
                key={node.nodeId}
                className="p-4 rounded-[16px] bg-slate-100/80 dark:bg-white/[0.04] border border-black/[0.06] dark:border-white/[0.08] space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="font-mono font-bold text-slate-900 dark:text-white block">
                      {node.nodeId}
                    </span>
                    <span className="text-[10px] font-semibold text-ios-cyan">
                      {resolveRole(node.nodeId, node.isGateway)}
                    </span>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      node.status === 'ONLINE'
                        ? 'bg-ios-green/15 text-ios-green'
                        : 'bg-slate-500/15 text-slate-400'
                    }`}
                  >
                    {node.status}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2 text-[11px] font-mono">
                  <div>
                    <span className="text-slate-500 block">RSSI</span>
                    <span>{node.avgRssi !== 0 ? `${node.avgRssi} dBm` : 'BLE Link'}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Max Hops</span>
                    <span>{node.hopCount}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">Packets</span>
                    <span>{node.totalPackets}</span>
                  </div>
                </div>
                <p className="text-[10px] text-slate-400">
                  Last Seen: {new Date(node.lastSeen).toLocaleString()}
                </p>
              </div>
            ))}
          </div>
        )}
      </GlassCard>

      {/* Multi-Hop Emergency Delivery Paths */}
      <GlassCard
        title="Mesh Relay Path Ledger"
        subtitle="Multi-hop paths reconstructed from relayed emergencies (LoRa & Phone-to-Phone BLE)"
      >
        {meshEmergencies.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-ios-secondary py-6 text-center">
            No multi-hop LoRa or Phone BLE relayed SOS alerts received yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-black/[0.06] dark:border-white/[0.08] text-[10px] font-bold uppercase text-slate-500 dark:text-ios-secondary">
                  <th className="py-2 pr-3">Code</th>
                  <th className="py-2 px-3">Channel</th>
                  <th className="py-2 px-3">Hops</th>
                  <th className="py-2 px-3">Relay Chain</th>
                  <th className="py-2 pl-3">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.04] dark:divide-white/[0.06] font-mono text-[11px]">
                {meshEmergencies.slice(0, 15).map((em) => (
                  <tr key={em.id}>
                    <td className="py-2.5 pr-3 font-bold text-slate-900 dark:text-white">{em.emergency_code}</td>
                    <td className="py-2.5 px-3">{em.communication_method}</td>
                    <td className="py-2.5 px-3">{em.hop_count || 1}</td>
                    <td className="py-2.5 px-3 text-ios-cyan">
                      {Array.isArray(em.relay_path) && em.relay_path.length > 0
                        ? em.relay_path.join(' -> ')
                        : 'Direct Hardware Bridge'}
                    </td>
                    <td className="py-2.5 pl-3 text-slate-500">
                      {new Date(em.created_at).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </GlassCard>

      {/* Raw Relay Logs */}
      <GlassCard title="Gateway Packet Ledger (relay_logs)" subtitle="Read-only hardware ingest feed">
        {loraStatus.recentLogs.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-ios-secondary py-6 text-center">
            Awaiting packets from Node 2 Gateway (GW_9B20).
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-black/[0.06] dark:border-white/[0.08] text-[10px] font-bold uppercase text-slate-500 dark:text-ios-secondary">
                  <th className="py-2 pr-3">Node ID</th>
                  <th className="py-2 px-3">Gateway</th>
                  <th className="py-2 px-3">Hop</th>
                  <th className="py-2 px-3">RSSI / SNR</th>
                  <th className="py-2 pl-3">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.04] dark:divide-white/[0.06] font-mono text-[11px]">
                {loraStatus.recentLogs.slice(0, 20).map((log) => (
                  <tr key={log.id}>
                    <td className="py-2.5 pr-3 font-bold">{log.node_id}</td>
                    <td className="py-2.5 px-3">{log.gateway_id || '—'}</td>
                    <td className="py-2.5 px-3">{log.hop_number}</td>
                    <td className="py-2.5 px-3">
                      {log.rssi ?? '—'} dBm / {log.snr ?? '—'} dB
                    </td>
                    <td className="py-2.5 pl-3 text-slate-500">
                      {new Date(log.received_at).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </GlassCard>
    </div>
  );
};
