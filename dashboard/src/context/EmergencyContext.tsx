import React, { createContext, useContext, useEffect, useState, useCallback, useMemo, useRef } from 'react';
import type { Emergency, RescueTeam, KpiStats, EmergencyStatus, EmergencyFilterOptions, RelayLog } from '../types';
import { EmergencyService } from '../services/emergencyService';
import { RescueTeamService } from '../services/rescueTeamService';
import { LoraService, type LoraNetworkStatus } from '../services/loraService';
import { LoraAdapter } from '../services/loraAdapter';
import { sosSoundService, shouldEnableSoundDefault } from '../services/sosSoundService';
import { useAuth } from './AuthContext';

interface EmergencyContextType {
  emergencies: Emergency[];
  filteredEmergencies: Emergency[];
  rescueTeams: RescueTeam[];
  loraStatus: LoraNetworkStatus;
  kpis: KpiStats;
  isLoading: boolean;
  isBackendConnected: boolean;
  errorMessage: string | null;
  selectedEmergency: Emergency | null;
  filters: EmergencyFilterOptions;
  soundAlertEnabled: boolean;
  isAlarmPlaying: boolean;
  isAudioBlocked: boolean;
  latestAlertEmergency: Emergency | null;
  dismissAlertNotification: () => void;
  setSoundAlertEnabled: (enabled: boolean) => void;
  triggerTestAlarm: () => Promise<boolean>;
  stopAlarm: () => void;
  unlockAudio: () => Promise<boolean>;
  setSelectedEmergency: (emergency: Emergency | null) => void;
  setFilters: React.Dispatch<React.SetStateAction<EmergencyFilterOptions>>;
  updateEmergencyStatus: (id: string, status: EmergencyStatus, note?: string, teamId?: string) => Promise<boolean>;
  assignTeam: (emergencyId: string, teamId: string, note?: string) => Promise<boolean>;
  refreshAll: () => Promise<void>;
}

const defaultFilters: EmergencyFilterOptions = {
  searchQuery: '',
  status: 'ALL',
  emergencyType: 'ALL',
  communicationMethod: 'ALL',
  isGuest: 'ALL',
  sortBy: 'created_at_desc',
};

const EmergencyContext = createContext<EmergencyContextType | undefined>(undefined);

export const EmergencyProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, systemRole, isOnApprovedLeave } = useAuth();
  const [emergencies, setEmergencies] = useState<Emergency[]>([]);
  const [latestAlertEmergency, setLatestAlertEmergency] = useState<Emergency | null>(null);
  const [rescueTeams, setRescueTeams] = useState<RescueTeam[]>([]);
  const [loraStatus, setLoraStatus] = useState<LoraNetworkStatus>({
    isHardwarePending: true,
    gatewayConnected: false,
    totalPackets: 0,
    activeNodesCount: 0,
    averageRssi: null,
    averageSnr: null,
    nodes: [],
    recentLogs: [],
  });
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isBackendConnected, setIsBackendConnected] = useState<boolean>(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [selectedEmergency, setSelectedEmergency] = useState<Emergency | null>(null);
  const [filters, setFilters] = useState<EmergencyFilterOptions>(defaultFilters);
  const [soundAlertEnabled, setSoundAlertEnabled] = useState<boolean>(() => {
    try {
      const saved = typeof localStorage !== 'undefined' ? localStorage.getItem('sorynth_sound_enabled') : null;
      return shouldEnableSoundDefault(saved);
    } catch {
      return true;
    }
  });
  const [soundPlaybackState, setSoundPlaybackState] = useState(() => sosSoundService.getState());
  const soundAlertRef = useRef<boolean>(soundAlertEnabled);
  const relayLogsRef = useRef<RelayLog[]>([]);
  const emergenciesRef = useRef<Emergency[]>([]);
  const notifiedEmergencyIdsRef = useRef<Set<string>>(new Set());

  const dismissAlertNotification = useCallback(() => {
    setLatestAlertEmergency(null);
    sosSoundService.stop();
  }, []);

  useEffect(() => {
    const unsubSound = sosSoundService.subscribe(() => {
      setSoundPlaybackState(sosSoundService.getState());
    });
    const unsubUnlock = sosSoundService.initAutoUnlock();
    return () => {
      unsubSound();
      unsubUnlock();
      sosSoundService.stop();
    };
  }, []);

  const handleSetSoundAlert = (enabled: boolean) => {
    setSoundAlertEnabled(enabled);
    soundAlertRef.current = enabled;
    if (!enabled) {
      sosSoundService.stop();
    } else {
      void sosSoundService.unlock();
    }
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('sorynth_sound_enabled', enabled ? 'true' : 'false');
      }
    } catch {
      // Ignore storage failure
    }
  };

  const triggerTestAlarm = useCallback(async (): Promise<boolean> => {
    return sosSoundService.play();
  }, []);

  const stopAlarm = useCallback((): void => {
    sosSoundService.stop();
  }, []);

  const unlockAudio = useCallback(async (): Promise<boolean> => {
    return sosSoundService.unlock();
  }, []);

  const loadData = useCallback(async () => {
    await Promise.resolve();
    if (!user) {
      setIsLoading(false);
      setErrorMessage(null);
      return;
    }
    setIsLoading(true);
    setErrorMessage(null);
    try {
      // 1. Fetch genuine emergencies from Supabase
      const fetchedEmergencies = await EmergencyService.getEmergencies();
      emergenciesRef.current = fetchedEmergencies;
      // Seed notified set on initial load/refresh so existing emergencies never replay alert sounds
      fetchedEmergencies.forEach((em) => notifiedEmergencyIdsRef.current.add(em.id));
      setEmergencies(fetchedEmergencies);
      setIsBackendConnected(true);

      // 2. Fetch rescue teams
      const fetchedTeams = await RescueTeamService.getRescueTeams();
      setRescueTeams(fetchedTeams);

      // 3. Fetch LoRa relay logs and analyze network state via genuine LoraAdapter + mesh emergencies
      const logs = await LoraService.getRelayLogs();
      relayLogsRef.current = logs;
      const analyzed = LoraAdapter.analyze(logs, fetchedEmergencies);
      setLoraStatus({
        ...analyzed,
        recentLogs: logs,
      });

    } catch (err: unknown) {
      const errorObj = typeof err === 'object' && err !== null ? (err as Record<string, unknown>) : {};
      const msg = typeof errorObj.message === 'string'
        ? errorObj.message
        : err instanceof Error
        ? err.message
        : 'Error connecting to database';
      const code = typeof errorObj.code === 'string' ? errorObj.code : '';
      console.warn('Backend data load notice:', msg, code);
      if (msg.includes('permission denied') || code === '42501') {
        setErrorMessage('Database RLS active: Operator permissions required. Run rbac_schema_setup.sql in Supabase SQL Editor.');
      } else {
        setErrorMessage(msg);
      }
      setIsBackendConnected(false);
    } finally {
      setIsLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (!user || isOnApprovedLeave) {
      sosSoundService.stop();
      setLatestAlertEmergency(null);
      setEmergencies([]);
      setRescueTeams([]);
      setSelectedEmergency(null);
      setErrorMessage(null);
      setIsLoading(false);
      return;
    }

    loadData();

    // Realtime subscriptions
    const syncLoraFromRefs = (logs: RelayLog[], list: Emergency[]) => {
      const analyzed = LoraAdapter.analyze(logs, list);
      setLoraStatus({
        ...analyzed,
        recentLogs: logs,
      });
    };

    const unsubscribeEmergencies = EmergencyService.subscribeToEmergencies(
      (newEmergency) => {
        if (systemRole === 'RESCUE_OPERATOR' && newEmergency.assigned_operator_id !== user.id) {
          return;
        }
        setEmergencies((prev) => {
          const next = prev.some((item) => item.id === newEmergency.id)
            ? prev
            : [newEmergency, ...prev];
          emergenciesRef.current = next;
          syncLoraFromRefs(relayLogsRef.current, next);
          return next;
        });

        const shouldAlertOperator =
          systemRole !== 'RESCUE_OPERATOR' ||
          newEmergency.assigned_operator_id === user.id;

        if (
          shouldAlertOperator &&
          !notifiedEmergencyIdsRef.current.has(newEmergency.id)
        ) {
          notifiedEmergencyIdsRef.current.add(newEmergency.id);
          setLatestAlertEmergency(newEmergency);
          if (soundAlertRef.current) {
            void sosSoundService.play({ loop: true });
          }
        }
      },
      (updatedEmergency) => {
        if (systemRole === 'RESCUE_OPERATOR') {
          if (updatedEmergency.assigned_operator_id !== user.id) {
            setEmergencies((prev) => {
              const next = prev.filter((e) => e.id !== updatedEmergency.id);
              emergenciesRef.current = next;
              syncLoraFromRefs(relayLogsRef.current, next);
              return next;
            });
            setSelectedEmergency((cur) => (cur?.id === updatedEmergency.id ? null : cur));
            return;
          }
          setEmergencies((prev) => {
            const exists = prev.some((e) => e.id === updatedEmergency.id);
            const next = exists
              ? prev.map((e) => (e.id === updatedEmergency.id ? updatedEmergency : e))
              : [updatedEmergency, ...prev];
            emergenciesRef.current = next;
            syncLoraFromRefs(relayLogsRef.current, next);
            return next;
          });
        } else {
          setEmergencies((prev) => {
            const next = prev.map((e) => (e.id === updatedEmergency.id ? updatedEmergency : e));
            emergenciesRef.current = next;
            syncLoraFromRefs(relayLogsRef.current, next);
            return next;
          });
        }
        setSelectedEmergency((current) =>
          current && current.id === updatedEmergency.id ? updatedEmergency : current
        );

        // Notify assigned operator in real time when an emergency is assigned to them
        const assignKey = `assign:${updatedEmergency.id}:${updatedEmergency.assigned_operator_id || ''}`;
        if (
          systemRole === 'RESCUE_OPERATOR' &&
          updatedEmergency.assigned_operator_id === user.id &&
          updatedEmergency.status === 'PENDING' &&
          !notifiedEmergencyIdsRef.current.has(assignKey)
        ) {
          notifiedEmergencyIdsRef.current.add(assignKey);
          setLatestAlertEmergency(updatedEmergency);
          if (soundAlertRef.current) {
            void sosSoundService.play({ loop: true });
          }
        }

        // Stop sound once emergency is acknowledged / handled
        if (['ACKNOWLEDGED', 'IN_ACTION', 'RESOLVED', 'CANCELLED'].includes(updatedEmergency.status)) {
          setLatestAlertEmergency((cur) => (cur?.id === updatedEmergency.id ? null : cur));
          sosSoundService.stop();
        }
      },
      (deletedId) => {
        setEmergencies((prev) => {
          const next = prev.filter((e) => e.id !== deletedId);
          emergenciesRef.current = next;
          syncLoraFromRefs(relayLogsRef.current, next);
          return next;
        });
        setSelectedEmergency((current) => (current && current.id === deletedId ? null : current));
      },
      (status) => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          wasDisconnected = true;
        } else if (status === 'SUBSCRIBED' && wasDisconnected) {
          wasDisconnected = false;
          void syncMissedOnReconnect();
        }
      }
    );

    let wasDisconnected = false;
    const syncMissedOnReconnect = async () => {
      try {
        const fetched = await EmergencyService.getEmergencies();
        const prevIds = new Set(emergenciesRef.current.map((e) => e.id));
        const newlyMissed = fetched.filter(
          (em) =>
            !prevIds.has(em.id) &&
            !notifiedEmergencyIdsRef.current.has(em.id) &&
            (systemRole !== 'RESCUE_OPERATOR' || em.assigned_operator_id === user.id)
        );
        emergenciesRef.current = fetched;
        setEmergencies(fetched);
        setIsBackendConnected(true);
        syncLoraFromRefs(relayLogsRef.current, fetched);
        if (newlyMissed.length > 0) {
          newlyMissed.forEach((em) => notifiedEmergencyIdsRef.current.add(em.id));
          setLatestAlertEmergency(newlyMissed[0]);
          if (soundAlertRef.current) {
            void sosSoundService.play({ loop: true });
          }
        }
      } catch (err) {
        console.warn('Reconnect sync error:', err);
      }
    };

    const handleOnline = () => {
      void syncMissedOnReconnect();
    };
    window.addEventListener('online', handleOnline);

    const unsubscribeTeams = RescueTeamService.subscribeToTeams(() => {
      RescueTeamService.getRescueTeams().then(setRescueTeams);
    });

    const unsubscribeLogs = LoraService.subscribeToRelayLogs(() => {
      LoraService.getRelayLogs().then((logs) => {
        relayLogsRef.current = logs;
        syncLoraFromRefs(logs, emergenciesRef.current);
      });
    });

    return () => {
      window.removeEventListener('online', handleOnline);
      unsubscribeEmergencies();
      unsubscribeTeams();
      unsubscribeLogs();
    };
  }, [user, systemRole, isOnApprovedLeave, loadData]);

  // Status updates
  const updateEmergencyStatus = async (
    id: string,
    status: EmergencyStatus,
    note?: string,
    teamId?: string
  ): Promise<boolean> => {
    try {
      const success = await EmergencyService.updateStatus(id, status, note, teamId);
      if (success) {
        const nowIso = new Date().toISOString();
        setEmergencies((prev) =>
          prev.map((e) =>
            e.id === id
              ? {
                  ...e,
                  status,
                  ...(teamId ? { assigned_team_id: teamId } : {}),
                  updated_at: nowIso,
                }
              : e
          )
        );
        setSelectedEmergency((current) =>
          current && current.id === id
            ? {
                ...current,
                status,
                ...(teamId ? { assigned_team_id: teamId } : {}),
                updated_at: nowIso,
              }
            : current
        );
        if (['ACKNOWLEDGED', 'IN_ACTION', 'RESOLVED', 'CANCELLED'].includes(status)) {
          sosSoundService.stop();
          setLatestAlertEmergency((cur) => (cur?.id === id ? null : cur));
        }
        return true;
      }
      return false;
    } catch (err) {
      console.error('Update status error:', err);
      throw err;
    }
  };

  // Team assignment
  const assignTeam = async (emergencyId: string, teamId: string, note?: string): Promise<boolean> => {
    try {
      const success = await EmergencyService.assignTeam(emergencyId, teamId, note);
      if (success) {
        const nowIso = new Date().toISOString();
        const assignedTeamObj = rescueTeams.find((t) => t.id === teamId) || null;
        setEmergencies((prev) =>
          prev.map((e) =>
            e.id === emergencyId
              ? { ...e, assigned_team_id: teamId, assigned_team: assignedTeamObj, status: 'IN_ACTION', updated_at: nowIso }
              : e
          )
        );
        setSelectedEmergency((current) =>
          current && current.id === emergencyId
            ? { ...current, assigned_team_id: teamId, assigned_team: assignedTeamObj, status: 'IN_ACTION', updated_at: nowIso }
            : current
        );
        sosSoundService.stop();
        setLatestAlertEmergency((cur) => (cur?.id === emergencyId ? null : cur));
        return true;
      }
      return false;
    } catch (err) {
      console.error('Assign team error:', err);
      throw err;
    }
  };

  // Filtered emergencies
  const filteredEmergencies = useMemo(() => {
    return emergencies.filter((em) => {
      // Search
      if (filters.searchQuery.trim() !== '') {
        const q = filters.searchQuery.toLowerCase();
        const matchCode = em.emergency_code.toLowerCase().includes(q);
        const matchName = (em.sender_name || '').toLowerCase().includes(q);
        const matchPhone = (em.sender_phone || '').includes(q);
        const matchMsg = (em.custom_message || '').toLowerCase().includes(q);
        if (!matchCode && !matchName && !matchPhone && !matchMsg) return false;
      }

      // Status
      if (filters.status !== 'ALL') {
        if (filters.status === 'RECEIVED') {
          if (!['PENDING', 'STORED', 'TRANSMITTING', 'RELAYED', 'DELIVERED'].includes(em.status)) return false;
        } else if (filters.status === 'RESPONDING') {
          if (em.status !== 'IN_ACTION') return false;
        } else if (em.status !== filters.status) {
          return false;
        }
      }

      // Emergency Type
      if (filters.emergencyType !== 'ALL' && em.emergency_type !== filters.emergencyType) {
        return false;
      }

      // Communication Method
      if (filters.communicationMethod !== 'ALL' && em.communication_method !== filters.communicationMethod) {
        return false;
      }

      // Guest / Registered
      if (filters.isGuest !== 'ALL') {
        if (filters.isGuest === 'GUEST' && !em.is_guest) return false;
        if (filters.isGuest === 'REGISTERED' && em.is_guest) return false;
      }

      return true;
    }).sort((a, b) => {
      if (filters.sortBy === 'created_at_asc') {
        return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
      }
      if (filters.sortBy === 'status') {
        return a.status.localeCompare(b.status);
      }
      if (filters.sortBy === 'type') {
        return a.emergency_type.localeCompare(b.emergency_type);
      }
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });
  }, [emergencies, filters]);

  // Dynamic KPIs from actual Supabase data
  const kpis = useMemo(() => {
    return EmergencyService.calculateKpis(
      emergencies,
      rescueTeams.length,
      loraStatus.activeNodesCount
    );
  }, [emergencies, rescueTeams, loraStatus]);

  return (
    <EmergencyContext.Provider
      value={{
        emergencies,
        filteredEmergencies,
        rescueTeams,
        loraStatus,
        kpis,
        isLoading,
        isBackendConnected,
        errorMessage,
        selectedEmergency,
        filters,
        soundAlertEnabled,
        isAlarmPlaying: soundPlaybackState.isPlaying,
        isAudioBlocked: soundPlaybackState.isAutoplayBlocked,
        latestAlertEmergency,
        dismissAlertNotification,
        setSoundAlertEnabled: handleSetSoundAlert,
        triggerTestAlarm,
        stopAlarm,
        unlockAudio,
        setSelectedEmergency,
        setFilters,
        updateEmergencyStatus,
        assignTeam,
        refreshAll: loadData,
      }}
    >
      {children}
    </EmergencyContext.Provider>
  );
};

export const useEmergencies = () => {
  const context = useContext(EmergencyContext);
  if (!context) {
    throw new Error('useEmergencies must be used within an EmergencyProvider');
  }
  return context;
};
