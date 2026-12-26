import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CheckCircle2,
  MapPin,
  Navigation,
  Radio,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useEmergencies } from '../../context/EmergencyContext';
import { EmergencyService } from '../../services/emergencyService';
import { KpiGrid } from '../../components/dashboard/KpiGrid';
import { RecentSosTable } from '../../components/dashboard/RecentSosTable';
import { SystemActivityTimeline } from '../../components/dashboard/SystemActivityTimeline';
import { EmergencyDetailDrawer } from '../../components/emergencies/EmergencyDetailDrawer';
import { EmergencyStatusBadge, EmergencyTypeBadge } from '../../components/common/StatusBadge';
import { SorynthLogo } from '../../components/common/SorynthLogo';
import { isEmergencyActiveForDispatch } from '../../utils/dispatchAvailability';
import { formatCoordinate } from '../../utils/coordinateUtils';
import type { EmergencyStatus } from '../../types';

export const OperatorDashboardPage: React.FC = () => {
  const { profile, employeeId, operatorRole } = useAuth();
  const {
    emergencies,
    selectedEmergency,
    setSelectedEmergency,
    updateEmergencyStatus,
    refreshAll,
  } = useEmergencies();
  const navigate = useNavigate();

  const [missionNote, setMissionNote] = useState('');
  const [missionBusy, setMissionBusy] = useState(false);
  const [missionFeedback, setMissionFeedback] = useState<string | null>(null);

  const myActiveMissions = useMemo(() => {
    if (!profile?.id) return [];
    return emergencies.filter(
      (e) => e.assigned_operator_id === profile.id && isEmergencyActiveForDispatch(e)
    );
  }, [emergencies, profile?.id]);

  const primaryMission = myActiveMissions[0] ?? null;

  const isPendingStep =
    primaryMission !== null &&
    ['PENDING', 'STORED', 'TRANSMITTING', 'RELAYED', 'DELIVERED'].includes(
      primaryMission.status
    );
  const isAckStep = primaryMission?.status === 'ACKNOWLEDGED';
  const isInActionStep = primaryMission?.status === 'IN_ACTION';

  const handleMissionStep = async (nextStatus: EmergencyStatus) => {
    if (!primaryMission) return;
    setMissionBusy(true);
    setMissionFeedback(null);
    try {
      await updateEmergencyStatus(
        primaryMission.id,
        nextStatus,
        missionNote.trim() || undefined
      );
      setMissionNote('');
      await refreshAll();
      setMissionFeedback(
        nextStatus === 'RESOLVED'
          ? `Incident ${primaryMission.emergency_code} resolved. You are now AVAILABLE for dispatch.`
          : `Mission ${primaryMission.emergency_code} updated to ${nextStatus}.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update mission status';
      setMissionFeedback(msg);
    } finally {
      setMissionBusy(false);
    }
  };

  const handleDeclineMission = async () => {
    if (!primaryMission) return;
    setMissionBusy(true);
    setMissionFeedback(null);
    try {
      const res = await EmergencyService.rejectAssignment(
        primaryMission.id,
        missionNote.trim() || 'Operator declined assignment'
      );
      if (res.success) {
        setMissionNote('');
        await refreshAll();
        setMissionFeedback(
          res.assignment_state === 'AUTO_ASSIGNED'
            ? 'SOS declined and auto-reassigned to next available operator.'
            : 'SOS declined and escalated to Department Head & Admin.'
        );
      } else {
        setMissionFeedback(res.error || 'Could not decline assignment');
      }
    } finally {
      setMissionBusy(false);
    }
  };

  return (
    <div className="space-y-6 pb-8">
      {/* Station Header */}
      <div className="glass-panel rounded-[22px] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border border-black/[0.06] dark:border-cyan-400/20">
        <div className="flex items-center gap-3.5">
          <SorynthLogo size="md" />
          <div>
            <h1 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              SORYNTH Station: {employeeId || 'Active'}
            </h1>
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#FF5500] dark:text-[#22D3EE] mt-0.5">
              SIGNAL BEYOND BOUNDARIES
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-300 mt-0.5">
              Field Rescue Operator Station • Role: {operatorRole || 'DISPATCHER'}
            </p>
          </div>
        </div>

        <div
          className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-full text-xs font-extrabold border self-start sm:self-center ${
            primaryMission
              ? 'bg-[#FF5500]/15 text-[#FF5500] border-[#FF5500]/40'
              : 'bg-cyan-500/15 text-sky-700 dark:text-[#22D3EE] border-cyan-500/35'
          }`}
        >
          <span
            className={`w-2 h-2 rounded-full animate-pulse ${
              primaryMission ? 'bg-[#FF5500]' : 'bg-[#22D3EE]'
            }`}
          />
          <span>
            {primaryMission
              ? `ON MISSION • ${primaryMission.emergency_code}`
              : 'AVAILABLE & ONLINE'}
          </span>
        </div>
      </div>

      {/* Guided Active Mission Card */}
      {primaryMission ? (
        <div className="glass-panel rounded-[22px] p-5 border-2 border-[#FF5500]/45 bg-[#FF5500]/[0.04] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <ShieldAlert className="w-5 h-5 text-[#FF5500]" />
              <span className="text-sm font-extrabold text-slate-900 dark:text-white">
                Assigned Active Mission:
              </span>
              <span className="font-mono text-sm font-extrabold text-[#FF5500]">
                {primaryMission.emergency_code}
              </span>
              <EmergencyTypeBadge type={primaryMission.emergency_type} />
              <EmergencyStatusBadge status={primaryMission.status} />
            </div>

            <button
              type="button"
              onClick={() => {
                setSelectedEmergency(primaryMission);
                navigate('/operator/map');
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-ios-blue text-white text-xs font-semibold hover:opacity-90"
            >
              <Navigation className="w-3.5 h-3.5" />
              <span>View on Tactical Map</span>
            </button>
          </div>

          {/* 3-Step Workflow Guide */}
          <div className="grid grid-cols-3 gap-2 text-[11px] font-bold">
            <div
              className={`px-3 py-2 rounded-xl border text-center ${
                isPendingStep
                  ? 'bg-[#FF5500]/20 border-[#FF5500] text-[#FF5500]'
                  : 'bg-ios-green/10 border-ios-green/30 text-ios-green'
              }`}
            >
              1. Acknowledge SOS
            </div>
            <div
              className={`px-3 py-2 rounded-xl border text-center ${
                isAckStep
                  ? 'bg-ios-blue/20 border-ios-blue text-ios-blue'
                  : isInActionStep
                  ? 'bg-ios-green/10 border-ios-green/30 text-ios-green'
                  : 'bg-black/5 dark:bg-white/[0.03] border-black/10 dark:border-white/10 text-slate-400'
              }`}
            >
              2. Mark In Action
            </div>
            <div
              className={`px-3 py-2 rounded-xl border text-center ${
                isInActionStep
                  ? 'bg-ios-green/20 border-ios-green text-ios-green'
                  : 'bg-black/5 dark:bg-white/[0.03] border-black/10 dark:border-white/10 text-slate-400'
              }`}
            >
              3. Resolve Incident
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs bg-white/60 dark:bg-[#070E1B]/60 p-3.5 rounded-2xl border border-black/[0.06] dark:border-white/[0.08]">
            <div>
              <span className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
                Distress Location &amp; Sender
              </span>
              <p className="font-mono font-semibold text-slate-900 dark:text-white mt-0.5 flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-[#FF5500]" />
                {formatCoordinate(primaryMission.latitude, primaryMission.longitude, 5)}
              </p>
              <p className="text-slate-600 dark:text-slate-300 mt-0.5">
                {primaryMission.sender_name || (primaryMission.is_guest ? 'Guest Citizen' : 'Verified User')}
                {primaryMission.sender_phone ? ` • ${primaryMission.sender_phone}` : ''}
              </p>
            </div>
            <div>
              <span className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
                SOS Distress Message
              </span>
              <p className="text-slate-800 dark:text-slate-200 mt-0.5">
                {primaryMission.custom_message || 'Immediate rescue assistance requested.'}
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5">
            <input
              type="text"
              value={missionNote}
              onChange={(e) => setMissionNote(e.target.value)}
              placeholder="Optional field update note (e.g., En route, arrived on scene)..."
              className="flex-1 px-3.5 py-2.5 rounded-xl border border-black/[0.08] dark:border-cyan-400/20 bg-white dark:bg-[#0B1426] text-xs text-slate-900 dark:text-white"
            />

            {isPendingStep && (
              <>
                <button
                  type="button"
                  disabled={missionBusy}
                  onClick={() => handleMissionStep('ACKNOWLEDGED')}
                  className="px-4 py-2.5 rounded-xl bg-[#FF5500] hover:bg-[#E04B00] text-white text-xs font-extrabold shadow-sm disabled:opacity-50"
                >
                  Step 1: Accept &amp; Acknowledge SOS
                </button>
                <button
                  type="button"
                  disabled={missionBusy}
                  onClick={handleDeclineMission}
                  className="px-3.5 py-2.5 rounded-xl bg-red-500/15 hover:bg-red-500/25 text-red-500 dark:text-red-300 border border-red-500/35 text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <XCircle className="w-3.5 h-3.5" />
                  <span>Decline / Re-Route</span>
                </button>
              </>
            )}

            {isAckStep && (
              <button
                type="button"
                disabled={missionBusy}
                onClick={() => handleMissionStep('IN_ACTION')}
                className="px-5 py-2.5 rounded-xl bg-ios-blue hover:bg-ios-blue/90 text-white text-xs font-extrabold shadow-sm disabled:opacity-50"
              >
                Step 2: Start Dispatch (Mark In Action)
              </button>
            )}

            {isInActionStep && (
              <button
                type="button"
                disabled={missionBusy}
                onClick={() => handleMissionStep('RESOLVED')}
                className="px-5 py-2.5 rounded-xl bg-ios-green hover:bg-ios-green/90 text-black text-xs font-extrabold shadow-sm inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>Step 3: Complete &amp; Resolve Incident</span>
              </button>
            )}
          </div>

          {missionFeedback && (
            <div className="p-2.5 rounded-xl bg-ios-blue/15 border border-ios-blue/30 text-ios-blue text-xs font-medium">
              {missionFeedback}
            </div>
          )}
        </div>
      ) : (
        <div className="glass-panel rounded-[20px] p-4 border border-cyan-500/25 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Radio className="w-5 h-5 text-[#22D3EE]" />
            <div>
              <p className="text-xs font-bold text-slate-900 dark:text-white">
                Standby — Ready for Smart Auto-Dispatch
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Your live 30s heartbeat is active. Assigned SOS missions will appear here with guided step-by-step actions.
              </p>
            </div>
          </div>
          {missionFeedback && (
            <span className="text-[11px] font-semibold text-ios-green">{missionFeedback}</span>
          )}
        </div>
      )}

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
