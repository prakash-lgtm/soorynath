import React, { useState } from 'react';
import { Shield, Plus, Phone, MapPin } from 'lucide-react';
import { useEmergencies } from '../../context/EmergencyContext';
import { RescueTeamService } from '../../services/rescueTeamService';
import { GlassCard } from '../common/GlassCard';
import { formatCoordinate } from '../../utils/coordinateUtils';
import type { RescueTeamStatus } from '../../types';

const TEAM_STATUS_COLORS: Record<RescueTeamStatus, string> = {
  ACTIVE: 'bg-ios-green/15 text-ios-green border-ios-green/30',
  ON_MISSION: 'bg-ios-blue/15 text-ios-blue border-ios-blue/30',
  STANDBY: 'bg-ios-orange/15 text-ios-orange border-ios-orange/30',
};

export const RescueTeamManager: React.FC = () => {
  const { rescueTeams, refreshAll } = useEmergencies();

  const [showCreateForm, setShowCreateForm] = useState(false);
  const [teamName, setTeamName] = useState('');
  const [zone, setZone] = useState('');
  const [phone, setPhone] = useState('');
  const [latStr, setLatStr] = useState('');
  const [lngStr, setLngStr] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const handleCreateTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      await RescueTeamService.createRescueTeam({
        team_name: teamName.trim(),
        jurisdiction_zone: zone.trim(),
        contact_phone: phone.trim(),
        status: 'ACTIVE',
        latitude: latStr.trim() ? parseFloat(latStr.trim()) : undefined,
        longitude: lngStr.trim() ? parseFloat(lngStr.trim()) : undefined,
      });
      setTeamName('');
      setZone('');
      setPhone('');
      setLatStr('');
      setLngStr('');
      setShowCreateForm(false);
      setFeedback('Rescue unit created successfully.');
      await refreshAll();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Failed to create unit');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatusChange = async (teamId: string, status: RescueTeamStatus) => {
    setFeedback(null);
    try {
      await RescueTeamService.updateTeamStatus(teamId, status);
      await refreshAll();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Failed to update readiness');
    }
  };

  return (
    <div className="space-y-6 pb-10">
      <div className="glass-panel rounded-[22px] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border border-black/[0.06] dark:border-cyan-400/15">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-[#FF5500]/15 border border-[#FF5500]/35 flex items-center justify-center text-[#FF5500]">
            <Shield className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-extrabold text-slate-900 dark:text-white tracking-tight">
              Rescue Teams &amp; Field Units
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-300">
              Manage unit readiness states and tactical deployment base coordinates
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowCreateForm((v) => !v)}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#FF5500] hover:bg-[#E04B00] text-white text-xs font-bold shadow-[0_6px_16px_-4px_rgba(255,85,0,0.5)]"
        >
          <Plus className="w-4 h-4" />
          <span>{showCreateForm ? 'Close Form' : 'Register Rescue Unit'}</span>
        </button>
      </div>

      {feedback && (
        <div className="p-3.5 rounded-[16px] bg-ios-blue/15 border border-ios-blue/30 text-xs text-ios-blue font-medium">
          {feedback}
        </div>
      )}

      {showCreateForm && (
        <GlassCard title="Register New Rescue Unit">
          <form onSubmit={handleCreateTeam} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
            <input
              required
              value={teamName}
              onChange={(e) => setTeamName(e.target.value)}
              placeholder="Unit Name (e.g. Alpha Squad)"
              className="px-3 py-2.5 rounded-[12px] border border-black/[0.08] dark:border-white/[0.1] bg-slate-50 dark:bg-black/40"
            />
            <input
              required
              value={zone}
              onChange={(e) => setZone(e.target.value)}
              placeholder="Jurisdiction Zone"
              className="px-3 py-2.5 rounded-[12px] border border-black/[0.08] dark:border-white/[0.1] bg-slate-50 dark:bg-black/40"
            />
            <input
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="Contact Phone"
              className="px-3 py-2.5 rounded-[12px] border border-black/[0.08] dark:border-white/[0.1] bg-slate-50 dark:bg-black/40"
            />
            <div className="flex gap-2">
              <input
                value={latStr}
                onChange={(e) => setLatStr(e.target.value)}
                placeholder="Lat (opt)"
                className="w-1/2 px-3 py-2.5 rounded-[12px] border border-black/[0.08] dark:border-white/[0.1] bg-slate-50 dark:bg-black/40"
              />
              <input
                value={lngStr}
                onChange={(e) => setLngStr(e.target.value)}
                placeholder="Lng (opt)"
                className="w-1/2 px-3 py-2.5 rounded-[12px] border border-black/[0.08] dark:border-white/[0.1] bg-slate-50 dark:bg-black/40"
              />
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="py-2.5 px-4 rounded-[12px] bg-ios-green text-black font-bold hover:opacity-90 disabled:opacity-50"
            >
              {submitting ? 'Saving...' : 'Create Unit'}
            </button>
          </form>
        </GlassCard>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {rescueTeams.map((team) => (
          <div key={team.id} className="glass-panel rounded-[20px] p-5 space-y-4 text-xs">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  {team.team_name}
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-ios-secondary">
                  Zone: {team.jurisdiction_zone}
                </p>
              </div>
              <span
                className={`px-2.5 py-0.5 rounded-full border text-[10px] font-bold ${TEAM_STATUS_COLORS[team.status]}`}
              >
                {team.status}
              </span>
            </div>

            <div className="space-y-1 text-[11px] text-slate-600 dark:text-slate-300">
              <div className="flex items-center gap-1.5">
                <Phone className="w-3.5 h-3.5 text-ios-blue" />
                <span>{team.contact_phone}</span>
              </div>
              <div className="flex items-center gap-1.5 font-mono">
                <MapPin className="w-3.5 h-3.5 text-ios-red" />
                <span>{formatCoordinate(team.latitude, team.longitude)}</span>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-1.5 pt-2 border-t border-black/[0.05] dark:border-white/[0.07]">
              {(['ACTIVE', 'ON_MISSION', 'STANDBY'] as RescueTeamStatus[]).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => handleStatusChange(team.id, st)}
                  className={`py-1.5 rounded-[10px] text-[10px] font-bold transition-all ${
                    team.status === st
                      ? 'bg-ios-blue text-white'
                      : 'bg-slate-100 dark:bg-white/[0.06] text-slate-600 dark:text-slate-300 hover:opacity-80'
                  }`}
                >
                  {st.replace('_', ' ')}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
