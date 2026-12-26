import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  MapPin,
  Radio,
  Shield,
  Clock,
  User,
  Phone,
  CheckCircle2,
  XCircle,
  Navigation,
} from 'lucide-react';
import { useEmergencies } from '../../context/EmergencyContext';
import { useAuth } from '../../context/AuthContext';
import { EmergencyService } from '../../services/emergencyService';
import { OperatorService } from '../../services/operatorService';
import { getOperatorEffectiveAvailability } from '../../utils/dispatchAvailability';
import { EmergencyStatusBadge, EmergencyTypeBadge } from '../common/StatusBadge';
import {
  formatCoordinate,
  type DrawerBoundingRect,
} from '../../utils/coordinateUtils';
import type {
  Emergency,
  EmergencyStatus,
  EmergencyUpdate,
  RelayLog,
  UserProfile,
  EmergencyAssignmentHistoryItem,
} from '../../types';

interface EmergencyDetailDrawerProps {
  emergency: Emergency | null;
  onClose: () => void;
  onViewOnMap?: (emergency: Emergency) => void;
  onDrawerRectChange?: (rect: DrawerBoundingRect | null) => void;
  hasBackdrop?: boolean;
}

export const EmergencyDetailDrawer: React.FC<EmergencyDetailDrawerProps> = ({
  emergency,
  onClose,
  onViewOnMap,
  onDrawerRectChange,
  hasBackdrop = true,
}) => {
  const { emergencies, rescueTeams, updateEmergencyStatus, assignTeam, refreshAll } = useEmergencies();
  const { profile, isAdmin, isDepartment } = useAuth();
  const drawerRef = useRef<HTMLDivElement | null>(null);

  const [selectedTeamId, setSelectedTeamId] = useState<string>('');
  const [selectedOperatorId, setSelectedOperatorId] = useState<string>('');
  const [deptOperators, setDeptOperators] = useState<UserProfile[]>([]);
  const [assignmentHistory, setAssignmentHistory] = useState<EmergencyAssignmentHistoryItem[]>([]);
  const [noteText, setNoteText] = useState<string>('');
  const [updates, setUpdates] = useState<EmergencyUpdate[]>([]);
  const [relayLogs, setRelayLogs] = useState<RelayLog[]>([]);
  const [isUpdating, setIsUpdating] = useState<boolean>(false);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);

  const emergencyId = emergency?.id ?? null;
  const assignedTeamDefault = emergency?.assigned_team_id || '';
  const assignedOperatorDefault = emergency?.assigned_operator_id || '';

  useEffect(() => {
    setSelectedTeamId(assignedTeamDefault);
    setSelectedOperatorId(assignedOperatorDefault);
    setNoteText('');
    setActionFeedback(null);

    if (!emergencyId) {
      setUpdates([]);
      setRelayLogs([]);
      setAssignmentHistory([]);
      return;
    }

    let active = true;
    Promise.all([
      EmergencyService.getEmergencyById(emergencyId),
      EmergencyService.getAssignmentHistory(emergencyId),
      isAdmin || isDepartment ? OperatorService.getOperators() : Promise.resolve([]),
    ])
      .then(([res, hist, ops]) => {
        if (!active) return;
        setUpdates(res.updates || []);
        setRelayLogs(res.relayLogs || []);
        setAssignmentHistory(hist || []);
        setDeptOperators(
          (ops || []).filter((o) =>
            ['RESCUE_OPERATOR', 'OPERATOR', 'RESPONDER'].includes(
              String(o.system_role || o.rescue_role || '').toUpperCase()
            ) || !['SUPER_ADMIN', 'ADMIN', 'DEPARTMENT'].includes(String(o.system_role || '').toUpperCase())
          )
        );
      })
      .catch(() => {
        if (!active) return;
        setUpdates([]);
        setRelayLogs([]);
        setAssignmentHistory([]);
      });

    return () => {
      active = false;
    };
  }, [emergencyId, assignedTeamDefault, assignedOperatorDefault, isAdmin, isDepartment]);

  useEffect(() => {
    if (!emergencyId || !onDrawerRectChange) {
      onDrawerRectChange?.(null);
      return;
    }

    const reportRect = () => {
      if (drawerRef.current) {
        const rect = drawerRef.current.getBoundingClientRect();
        onDrawerRectChange({
          left: rect.left,
          width: rect.width,
          right: rect.right,
        });
      }
    };

    reportRect();
    window.addEventListener('resize', reportRect);
    const observer =
      typeof ResizeObserver !== 'undefined' && drawerRef.current
        ? new ResizeObserver(reportRect)
        : null;
    if (observer && drawerRef.current) {
      observer.observe(drawerRef.current);
    }

    return () => {
      window.removeEventListener('resize', reportRect);
      observer?.disconnect();
      onDrawerRectChange(null);
    };
  }, [emergencyId, onDrawerRectChange]);

  if (!emergency) return null;

  const handleStatusChange = async (newStatus: EmergencyStatus) => {
    setIsUpdating(true);
    setActionFeedback(null);
    try {
      await updateEmergencyStatus(
        emergency.id,
        newStatus,
        noteText.trim() || undefined,
        selectedTeamId || undefined
      );
      setActionFeedback(`Updated incident status to ${newStatus}`);
      setNoteText('');
      await refreshAll();
      const refreshed = await EmergencyService.getEmergencyById(emergency.id);
      setUpdates(refreshed.updates || []);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : typeof err === 'object' && err !== null && 'message' in err
          ? String((err as { message: unknown }).message)
          : 'Failed to update status';
      setActionFeedback(msg);
    } finally {
      setIsUpdating(false);
    }
  };

  const handleAssignTeamOnly = async () => {
    if (!selectedTeamId) return;
    setIsUpdating(true);
    setActionFeedback(null);
    try {
      await assignTeam(
        emergency.id,
        selectedTeamId,
        noteText.trim() || 'Dispatched rescue unit'
      );
      setActionFeedback('Rescue unit assigned & dispatched');
      const refreshed = await EmergencyService.getEmergencyById(emergency.id);
      setUpdates(refreshed.updates || []);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : typeof err === 'object' && err !== null && 'message' in err
          ? String((err as { message: unknown }).message)
          : 'Failed to assign team';
      setActionFeedback(msg);
    } finally {
      setIsUpdating(false);
    }
  };

  const handleAssignOperator = async () => {
    if (!emergency || !selectedOperatorId) return;
    setIsUpdating(true);
    setActionFeedback(null);
    try {
      const res = await EmergencyService.assignOperator(
        emergency.id,
        selectedOperatorId,
        noteText.trim() || undefined
      );
      if (res.success) {
        setActionFeedback('Assigned to department operator (manual override logged)');
        setNoteText('');
        await refreshAll();
        const [emRes, hist] = await Promise.all([
          EmergencyService.getEmergencyById(emergency.id),
          EmergencyService.getAssignmentHistory(emergency.id),
        ]);
        setUpdates(emRes.updates || []);
        setAssignmentHistory(hist || []);
      } else {
        setActionFeedback(res.error || 'Operator assignment failed');
      }
    } finally {
      setIsUpdating(false);
    }
  };

  const handleRejectAssignment = async () => {
    if (!emergency) return;
    setIsUpdating(true);
    setActionFeedback(null);
    try {
      const res = await EmergencyService.rejectAssignment(
        emergency.id,
        noteText.trim() || 'Declined by assigned operator'
      );
      if (res.success) {
        setActionFeedback(
          res.assignment_state === 'AUTO_ASSIGNED'
            ? 'SOS declined and auto-reassigned to next eligible operator.'
            : 'SOS declined and escalated to Department Head & Admin.'
        );
        setNoteText('');
        await refreshAll();
      } else {
        setActionFeedback(res.error || 'Could not decline SOS');
      }
    } finally {
      setIsUpdating(false);
    }
  };

  return (
    <>
      {hasBackdrop && (
        <div
          className="fixed inset-0 z-40 bg-black/40 backdrop-blur-[2px]"
          onClick={onClose}
        />
      )}

      <aside
        ref={drawerRef}
        data-testid="emergency-detail-drawer"
        style={{
          position: 'fixed',
          top: 0,
          right: 0,
          bottom: 0,
          width: '100%',
          maxWidth: 'min(100vw, 36rem)',
          zIndex: 50,
        }}
        className="bg-white/95 dark:bg-[#0B1426]/95 backdrop-blur-2xl border-l border-black/[0.08] dark:border-cyan-400/20 shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="p-5 border-b border-black/[0.06] dark:border-white/[0.08] flex items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-base font-extrabold text-slate-900 dark:text-white">
                {emergency.emergency_code}
              </span>
              <EmergencyStatusBadge status={emergency.status} />
              <EmergencyTypeBadge type={emergency.emergency_type} />
            </div>
            <p className="text-[11px] text-slate-500 dark:text-ios-secondary mt-1">
              Reported {new Date(emergency.created_at).toLocaleString()}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close emergency drawer"
            className="p-2 rounded-full bg-slate-100 dark:bg-white/[0.08] hover:bg-slate-200 dark:hover:bg-white/[0.15] text-slate-600 dark:text-white transition-all"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
          {actionFeedback && (
            <div className="p-3 rounded-[14px] bg-ios-blue/15 border border-ios-blue/30 text-ios-blue font-medium">
              {actionFeedback}
            </div>
          )}

          {/* Locate on Command Map button */}
          {onViewOnMap && (
            <button
              type="button"
              data-testid="locate-on-map-btn"
              onClick={() => onViewOnMap(emergency)}
              className="w-full py-2.5 px-4 rounded-[14px] bg-ios-blue hover:bg-ios-blue/90 text-white font-semibold flex items-center justify-center gap-2 shadow-ios-pill transition-all"
            >
              <Navigation className="w-4 h-4" />
              <span>Locate On Command Map</span>
            </button>
          )}

          {/* Victim & Sender Details */}
          <div className="p-4 rounded-[18px] bg-slate-100/80 dark:bg-white/[0.04] border border-black/[0.06] dark:border-white/[0.08] space-y-2.5">
            <h4 className="font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <User className="w-4 h-4 text-ios-blue" />
              <span>Victim & Sender Details</span>
            </h4>
            <div className="grid grid-cols-2 gap-3 text-[11px]">
              <div>
                <span className="text-slate-500 dark:text-ios-secondary block">Name</span>
                <span className="font-semibold text-slate-900 dark:text-white">
                  {emergency.sender_name || (emergency.is_guest ? 'Guest Citizen' : 'Unknown')}
                </span>
              </div>
              <div>
                <span className="text-slate-500 dark:text-ios-secondary block">Contact</span>
                <span className="font-semibold text-slate-900 dark:text-white inline-flex items-center gap-1">
                  <Phone className="w-3 h-3 text-ios-green" />
                  {emergency.sender_phone || 'Not provided'}
                </span>
              </div>
            </div>
            {emergency.custom_message && (
              <div className="pt-2 border-t border-black/[0.05] dark:border-white/[0.07]">
                <span className="text-[10px] uppercase tracking-wider text-slate-500 dark:text-ios-secondary block mb-1">
                  SOS Distress Note
                </span>
                <p className="text-slate-800 dark:text-slate-200 leading-relaxed">
                  {emergency.custom_message}
                </p>
              </div>
            )}
          </div>

          {/* Target Geolocation */}
          <div className="p-4 rounded-[18px] bg-slate-100/80 dark:bg-white/[0.04] border border-black/[0.06] dark:border-white/[0.08] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h4 className="font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <MapPin className="w-4 h-4 text-ios-red" />
                <span>Target Geolocation</span>
              </h4>
              <span className="px-2.5 py-0.5 rounded-full bg-slate-200 dark:bg-white/10 text-slate-700 dark:text-slate-300 text-[10px] font-semibold">
                {emergency.accuracy_meters ? `Accuracy: ±${Math.round(emergency.accuracy_meters)}m` : 'GNSS / Mesh Fix'}
              </span>
            </div>
            {formatCoordinate(emergency.latitude, emergency.longitude, 6) !== '—' ? (
              <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
                <span className="text-slate-900 dark:text-white font-semibold">
                  {formatCoordinate(emergency.latitude, emergency.longitude, 6)}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const coords = formatCoordinate(emergency.latitude, emergency.longitude, 6);
                      if (typeof navigator !== 'undefined' && navigator.clipboard) {
                        void navigator.clipboard.writeText(coords);
                      }
                      setActionFeedback(`Copied coordinates (${coords})`);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-slate-200/80 hover:bg-slate-300 dark:bg-white/10 dark:hover:bg-white/15 text-slate-800 dark:text-white font-sans text-[10px] font-semibold"
                  >
                    Copy
                  </button>
                  <a
                    href={`https://www.google.com/maps?q=${emergency.latitude},${emergency.longitude}`}
                    target="_blank"
                    rel="noreferrer"
                    className="px-2.5 py-1 rounded-lg bg-ios-blue/15 hover:bg-ios-blue/25 text-ios-blue font-sans text-[10px] font-semibold"
                  >
                    Google Maps ↗
                  </a>
                </div>
              </div>
            ) : (
              <p className="text-[11px] text-ios-orange font-medium">
                GPS Fix Unavailable (Indoor / Cold GNSS at time of alert)
              </p>
            )}
          </div>

          {/* Radio Frequency & LoRa Mesh Telemetry */}
          <div className="p-4 rounded-[18px] bg-slate-100/80 dark:bg-white/[0.04] border border-black/[0.06] dark:border-white/[0.08] space-y-2">
            <h4 className="font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Radio className="w-4 h-4 text-ios-purple" />
              <span>Radio Frequency & LoRa Mesh Telemetry</span>
            </h4>
            <div className="grid grid-cols-3 gap-2 text-[11px]">
              <div>
                <span className="text-slate-500 dark:text-ios-secondary block">Method</span>
                <span className="font-mono font-semibold text-slate-900 dark:text-white">
                  {emergency.communication_method}
                </span>
              </div>
              <div>
                <span className="text-slate-500 dark:text-ios-secondary block">Hop Count</span>
                <span className="font-mono font-semibold text-slate-900 dark:text-white">
                  {emergency.hop_count ?? 0}
                </span>
              </div>
              <div>
                <span className="text-slate-500 dark:text-ios-secondary block">Relay Path</span>
                <span className="font-mono font-semibold text-slate-900 dark:text-white truncate block">
                  {emergency.relay_path?.join(' → ') || 'Direct'}
                </span>
              </div>
            </div>
          </div>

          {/* Dispatch Controls */}
          <div className="p-4 rounded-[18px] bg-slate-100/80 dark:bg-white/[0.04] border border-black/[0.06] dark:border-white/[0.08] space-y-3">
            <h4 className="font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Shield className="w-4 h-4 text-ios-blue" />
              <span>Rescue Dispatch & Status Controls</span>
            </h4>

            {(isAdmin || isDepartment) && (
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-ios-secondary mb-1">
                  Assign / Override Department Operator:
                </label>
                {emergency.assignment_state === 'NO_ELIGIBLE_OPERATOR' && (
                  <p className="text-[11px] font-semibold text-red-500 dark:text-red-300 mb-1.5">
                    URGENT: No online AVAILABLE operator — manual assignment required.
                  </p>
                )}
                <div className="flex gap-2">
                  <select
                    value={selectedOperatorId}
                    onChange={(e) => setSelectedOperatorId(e.target.value)}
                    className="flex-1 px-3 py-2 rounded-[12px] border border-black/[0.08] dark:border-cyan-400/20 bg-white dark:bg-[#0F1C36] text-xs text-slate-900 dark:text-white"
                  >
                    <option value="">-- Select Department Operator --</option>
                    {deptOperators.map((op) => {
                      const eff = getOperatorEffectiveAvailability(op, emergencies);
                      const label =
                        eff.status === 'ON_MISSION'
                          ? `ON_MISSION • ${eff.activeMission?.emergency_code || 'SOS'}`
                          : eff.status;
                      return (
                        <option key={op.id} value={op.id}>
                          {op.full_name} ({op.employee_id || 'OP'} • {label})
                        </option>
                      );
                    })}
                  </select>
                  <button
                    type="button"
                    disabled={!selectedOperatorId || isUpdating}
                    onClick={handleAssignOperator}
                    className="px-3.5 py-2 rounded-[12px] bg-[#FF5500] hover:bg-[#E04B00] text-white font-semibold disabled:opacity-40"
                  >
                    Assign
                  </button>
                </div>
              </div>
            )}

            {emergency.assigned_operator_id === profile?.id && emergency.status === 'PENDING' && (
              <button
                type="button"
                disabled={isUpdating}
                onClick={handleRejectAssignment}
                className="w-full py-2 px-3 rounded-[12px] bg-red-500/15 hover:bg-red-500/25 text-red-500 dark:text-red-300 border border-red-500/35 font-semibold transition-all disabled:opacity-50"
              >
                Decline / Re-Route SOS to Next Operator
              </button>
            )}

            {(isAdmin || isDepartment) && (
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-ios-secondary mb-1">
                  Assign Rescue Unit:
                </label>
                <div className="flex gap-2">
                  <select
                    value={selectedTeamId}
                    onChange={(e) => setSelectedTeamId(e.target.value)}
                    className="flex-1 px-3 py-2 rounded-[12px] border border-black/[0.08] dark:border-white/[0.1] bg-white dark:bg-black/50 text-xs text-slate-900 dark:text-white"
                  >
                    <option value="">-- Select Rescue Team --</option>
                    {rescueTeams.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.team_name} ({t.jurisdiction_zone} • {t.status})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={!selectedTeamId || isUpdating}
                    onClick={handleAssignTeamOnly}
                    className="px-3.5 py-2 rounded-[12px] bg-ios-blue text-white font-semibold disabled:opacity-40"
                  >
                    Assign
                  </button>
                </div>
              </div>
            )}

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-ios-secondary mb-1">
                Action / Log Note:
              </label>
              <textarea
                rows={2}
                value={noteText}
                onChange={(e) => setNoteText(e.target.value)}
                placeholder="Enter dispatch instructions or field update..."
                className="w-full px-3 py-2 rounded-[12px] border border-black/[0.08] dark:border-white/[0.1] bg-white dark:bg-black/50 text-xs text-slate-900 dark:text-white resize-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                disabled={isUpdating}
                onClick={() => handleStatusChange('ACKNOWLEDGED')}
                className="py-2 px-3 rounded-[12px] bg-ios-orange/15 hover:bg-ios-orange/25 text-ios-orange border border-ios-orange/30 font-semibold transition-all disabled:opacity-50"
              >
                Acknowledge SOS
              </button>
              <button
                type="button"
                disabled={isUpdating}
                onClick={() => handleStatusChange('IN_ACTION')}
                className="py-2 px-3 rounded-[12px] bg-ios-blue/15 hover:bg-ios-blue/25 text-ios-blue border border-ios-blue/30 font-semibold transition-all disabled:opacity-50"
              >
                Mark In Action
              </button>
              <button
                type="button"
                disabled={isUpdating}
                onClick={() => handleStatusChange('RESOLVED')}
                className="py-2 px-3 rounded-[12px] bg-ios-green/15 hover:bg-ios-green/25 text-ios-green border border-ios-green/30 font-semibold inline-flex items-center justify-center gap-1.5 transition-all disabled:opacity-50"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Resolve Incident</span>
              </button>
              <button
                type="button"
                disabled={isUpdating}
                onClick={() => handleStatusChange('CANCELLED')}
                className="py-2 px-3 rounded-[12px] bg-slate-500/15 hover:bg-slate-500/25 text-slate-600 dark:text-slate-300 border border-slate-500/30 font-semibold inline-flex items-center justify-center gap-1.5 transition-all disabled:opacity-50"
              >
                <XCircle className="w-3.5 h-3.5" />
                <span>Cancel Alert</span>
              </button>
            </div>
            {actionFeedback && (
              <div className="p-2.5 rounded-[12px] bg-ios-blue/15 border border-ios-blue/30 text-ios-blue text-[11px] font-medium">
                {actionFeedback}
              </div>
            )}
          </div>

          {/* Dispatch & Escalation History */}
          {assignmentHistory.length > 0 && (
            <div className="p-4 rounded-[18px] bg-slate-100/80 dark:bg-white/[0.04] border border-black/[0.06] dark:border-white/[0.08] space-y-2.5">
              <h4 className="font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Shield className="w-4 h-4 text-[#FF5500]" />
                <span>Smart Dispatch History</span>
              </h4>
              <div className="space-y-2">
                {assignmentHistory.map((h) => (
                  <div
                    key={h.id}
                    className="p-2.5 rounded-[12px] bg-white/80 dark:bg-white/[0.03] border border-black/[0.05] dark:border-white/[0.06] text-[11px]"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-900 dark:text-white">{h.action}</span>
                      <span className="text-[10px] text-slate-500 dark:text-ios-secondary">
                        {new Date(h.created_at).toLocaleTimeString()}
                      </span>
                    </div>
                    {h.reason && (
                      <p className="text-slate-600 dark:text-slate-300 mt-0.5">{h.reason}</p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Logged Gateway RF Packets */}
          <div className="p-4 rounded-[18px] bg-slate-100/80 dark:bg-white/[0.04] border border-black/[0.06] dark:border-white/[0.08] space-y-2">
            <h4 className="font-bold text-slate-900 dark:text-white">
              Logged Gateway RF Packets (relay_logs)
            </h4>
            {relayLogs.length === 0 ? (
              <p className="text-[11px] text-slate-500 dark:text-ios-secondary">
                No LoRa gateway packets recorded for this incident.
              </p>
            ) : (
              <div className="space-y-2">
                {relayLogs.map((log) => (
                  <div
                    key={log.id}
                    className="p-2.5 rounded-[12px] bg-white/70 dark:bg-black/40 border border-black/[0.05] dark:border-white/[0.06] font-mono text-[11px]"
                  >
                    <div className="flex justify-between">
                      <span className="font-bold text-slate-900 dark:text-white">
                        {log.node_id} → {log.gateway_id || 'GW'}
                      </span>
                      <span className="text-ios-cyan">
                        RSSI {log.rssi ?? '—'} • SNR {log.snr ?? '—'}
                      </span>
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-ios-secondary mt-0.5">
                      Hop {log.hop_number} • {new Date(log.received_at).toLocaleString()}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Incident Audit Timeline */}
          <div className="p-4 rounded-[18px] bg-slate-100/80 dark:bg-white/[0.04] border border-black/[0.06] dark:border-white/[0.08] space-y-2">
            <h4 className="font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Clock className="w-4 h-4 text-ios-orange" />
              <span>Incident Audit Timeline</span>
            </h4>
            {updates.length === 0 ? (
              <p className="text-[11px] text-slate-500 dark:text-ios-secondary">
                No operator status transitions recorded yet.
              </p>
            ) : (
              <div className="space-y-2">
                {updates.map((upd) => (
                  <div
                    key={upd.id}
                    className="p-2.5 rounded-[12px] bg-white/70 dark:bg-black/40 border border-black/[0.05] dark:border-white/[0.06]"
                  >
                    <div className="flex items-center justify-between text-[11px]">
                      <EmergencyStatusBadge status={upd.new_status} size="sm" />
                      <span className="text-[10px] text-slate-400">
                        {new Date(upd.created_at).toLocaleString()}
                      </span>
                    </div>
                    {upd.note && (
                      <p className="text-[11px] text-slate-700 dark:text-slate-300 mt-1.5">
                        {upd.note}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </aside>
    </>
  );
};
