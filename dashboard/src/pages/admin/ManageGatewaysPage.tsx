import React, { useEffect, useState } from 'react';
import { Cpu, Plus, RefreshCw, Copy, Check, ShieldAlert, X } from 'lucide-react';
import { LoraService } from '../../services/loraService';
import { GlassCard } from '../../components/common/GlassCard';
import type { GatewayStatus, LoraGateway } from '../../types';

export const ManageGatewaysPage: React.FC = () => {
  const [gateways, setGateways] = useState<LoraGateway[]>([]);
  const [loading, setLoading] = useState(true);
  const [gatewayId, setGatewayId] = useState('GW_9B20');
  const [gatewayName, setGatewayName] = useState('Primary LoRa Base Gateway');
  const [notes, setNotes] = useState('');
  const [oneTimeSecret, setOneTimeSecret] = useState<string | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadGateways = async () => {
    setLoading(true);
    try {
      const list = await LoraService.getRegisteredGateways();
      setGateways(list);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadGateways();
  }, []);

  const handleRegisterGateway = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const token = LoraService.generateSecureToken();
    const res = await LoraService.registerGateway(gatewayId.trim(), gatewayName.trim(), token, notes.trim() || undefined);
    if (!res.success) {
      setError(res.error || 'Failed to register gateway.');
      return;
    }
    setOneTimeSecret(token);
    setCopiedSecret(false);
    await loadGateways();
  };

  const handleRotateToken = async (id: string) => {
    setError(null);
    const nextToken = LoraService.generateSecureToken();
    const res = await LoraService.rotateGatewayToken(id, nextToken);
    if (!res.success) {
      setError(res.error || 'Failed to rotate gateway token.');
      return;
    }
    setOneTimeSecret(nextToken);
    setCopiedSecret(false);
  };

  const handleSetStatus = async (id: string, status: GatewayStatus) => {
    setError(null);
    const res = await LoraService.setGatewayStatus(id, status);
    if (!res.success) {
      setError(res.error || 'Failed to update gateway status.');
      return;
    }
    await loadGateways();
  };

  return (
    <div className="space-y-6 pb-10">
      <div className="glass-panel rounded-[22px] p-5 border border-black/[0.06] dark:border-cyan-400/15">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-cyan-500/15 border border-cyan-500/35 flex items-center justify-center text-[#22D3EE]">
            <Cpu className="w-4 h-4" />
          </div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">
            LoRa Gateway Provisioning
          </h1>
        </div>
        <p className="text-xs text-slate-500 dark:text-ios-secondary">
          Cryptographic 256-bit gateway token provisioning and lifecycle control
        </p>
      </div>

      {error && (
        <div className="p-3.5 rounded-[16px] bg-ios-red/15 border border-ios-red/35 text-xs text-ios-red font-medium">
          {error}
        </div>
      )}

      {oneTimeSecret && (
        <div className="p-4 rounded-[18px] bg-ios-green/15 border border-ios-green/35 space-y-2 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-bold text-ios-green flex items-center gap-1.5">
              <ShieldAlert className="w-4 h-4" />
              One-Time Gateway Secret Generated (Never stored in browser storage)
            </span>
            <button type="button" onClick={() => setOneTimeSecret(null)}>
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex items-center gap-2">
            <code className="flex-1 p-2.5 rounded-xl bg-black/40 text-white font-mono text-[11px] break-all">
              {oneTimeSecret}
            </code>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText(oneTimeSecret);
                setCopiedSecret(true);
              }}
              className="px-3 py-2 rounded-xl bg-ios-green text-black font-bold inline-flex items-center gap-1"
            >
              {copiedSecret ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedSecret ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
        </div>
      )}

      <GlassCard title="Register Physical ESP32 Gateway">
        <form onSubmit={handleRegisterGateway} className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
          <input
            required
            value={gatewayId}
            onChange={(e) => setGatewayId(e.target.value)}
            placeholder="Gateway ID (e.g. GW_9B20)"
            className="px-3 py-2.5 rounded-[12px] border border-black/[0.08] dark:border-white/[0.1] bg-slate-50 dark:bg-black/40 font-mono"
          />
          <input
            required
            value={gatewayName}
            onChange={(e) => setGatewayName(e.target.value)}
            placeholder="Station Name"
            className="px-3 py-2.5 rounded-[12px] border border-black/[0.08] dark:border-white/[0.1] bg-slate-50 dark:bg-black/40"
          />
          <input
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Deployment Notes"
            className="px-3 py-2.5 rounded-[12px] border border-black/[0.08] dark:border-white/[0.1] bg-slate-50 dark:bg-black/40"
          />
          <button
            type="submit"
            className="inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-[12px] bg-ios-blue text-white font-semibold"
          >
            <Plus className="w-4 h-4" />
            <span>Register & Issue Token</span>
          </button>
        </form>
      </GlassCard>

      <GlassCard title="Registered Gateways">
        {loading ? (
          <p className="text-xs text-slate-500 py-8 text-center">Loading gateways...</p>
        ) : gateways.length === 0 ? (
          <p className="text-xs text-slate-500 py-8 text-center">No gateways registered yet.</p>
        ) : (
          <div className="space-y-3 text-xs">
            {gateways.map((gw) => (
              <div
                key={gw.gateway_id}
                className="p-4 rounded-[16px] bg-slate-100/80 dark:bg-white/[0.04] border border-black/[0.06] dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-3"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-slate-900 dark:text-white">
                      {gw.gateway_id}
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-ios-blue/15 text-ios-blue">
                      {gw.status}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-ios-secondary">
                    {gw.gateway_name} • {gw.notes || 'Standard Gateway'}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleRotateToken(gw.gateway_id)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[10px] bg-slate-200 dark:bg-white/10 font-semibold"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Rotate Token</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSetStatus(gw.gateway_id, gw.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE')}
                    className="px-3 py-1.5 rounded-[10px] bg-ios-orange/15 text-ios-orange font-semibold"
                  >
                    {gw.status === 'ACTIVE' ? 'Suspend' : 'Activate'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSetStatus(gw.gateway_id, 'REVOKED')}
                    className="px-3 py-1.5 rounded-[10px] bg-ios-red/15 text-ios-red font-semibold"
                  >
                    Revoke
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </GlassCard>
    </div>
  );
};
