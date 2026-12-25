import React from 'react';
import { Radio, MapPin } from 'lucide-react';
import { KpiGrid } from '../components/dashboard/KpiGrid';
import { RecentSosTable } from '../components/dashboard/RecentSosTable';
import { CategoryChart } from '../components/dashboard/CategoryChart';
import { StatusChart } from '../components/dashboard/StatusChart';
import { CommStatusWidget } from '../components/dashboard/CommStatusWidget';
import { SystemActivityTimeline } from '../components/dashboard/SystemActivityTimeline';
import { EmergencyDetailDrawer } from '../components/emergencies/EmergencyDetailDrawer';
import { SorynthLogo } from '../components/common/SorynthLogo';
import { useEmergencies } from '../context/EmergencyContext';
import { useAuth } from '../context/AuthContext';
import { useNavigate } from 'react-router-dom';

export const OverviewPage: React.FC = () => {
  const { selectedEmergency, setSelectedEmergency, kpis, isBackendConnected, loraStatus } = useEmergencies();
  const { isAdmin } = useAuth();
  const navigate = useNavigate();

  return (
    <div className="space-y-6">
      {/* Command Operations Hero Strip */}
      <div className="glass-panel rounded-[22px] p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4 border border-black/[0.06] dark:border-cyan-400/15">
        <div className="flex items-center gap-3.5">
          <SorynthLogo size="md" />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white tracking-tight">
                SORYNTH Emergency Command Overview
              </h2>
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border ${
                  isBackendConnected
                    ? 'bg-ios-green/15 text-ios-green border-ios-green/30'
                    : 'bg-ios-red/15 text-ios-red border-ios-red/30'
                }`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${isBackendConnected ? 'bg-ios-green animate-pulse' : 'bg-ios-red'}`} />
                {isBackendConnected ? 'Realtime Connected' : 'Backend Reconnecting'}
              </span>
            </div>
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-sky-600 dark:text-[#48cae4] mt-0.5">
              SIGNAL BEYOND BOUNDARIES
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-300 mt-0.5">
              {kpis.activeEmergencies} active alert(s) • {loraStatus.nodes.length} LoRa / BLE mesh node(s) detected • 433 MHz SF12 + BLE Relay
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => navigate(isAdmin ? '/admin/map' : '/operator/map')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-100 hover:bg-slate-200 dark:bg-[#102438] dark:hover:bg-[#16314c] dark:border dark:border-cyan-400/20 text-slate-800 dark:text-white transition-colors"
          >
            <MapPin className="w-3.5 h-3.5 text-cyan-500 dark:text-[#48cae4]" />
            <span>Tactical Map</span>
          </button>
          {isAdmin && (
            <button
              type="button"
              onClick={() => navigate('/admin/network')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-amber-500/15 hover:bg-amber-500/25 text-amber-700 dark:text-amber-300 border border-amber-500/30 transition-colors"
            >
              <Radio className="w-3.5 h-3.5" />
              <span>LoRa Mesh Telemetry</span>
            </button>
          )}
        </div>
      </div>

      {/* 6 Key Performance Indicator Cards */}
      <KpiGrid />

      {/* Main Grid: Live Emergency Feed & System Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2">
          <RecentSosTable onSelectEmergency={setSelectedEmergency} />
        </div>
        <div className="lg:col-span-1">
          <SystemActivityTimeline />
        </div>
      </div>

      {/* Charts Grid: Categories & Lifecycle Status */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <CategoryChart />
        <StatusChart />
      </div>

      {/* Communication Health & Protocol Monitoring */}
      <CommStatusWidget />

      {/* Slide-over Detail Drawer */}
      <EmergencyDetailDrawer
        emergency={selectedEmergency}
        onClose={() => setSelectedEmergency(null)}
        onViewOnMap={(em) => {
          setSelectedEmergency(em);
          navigate('/admin/map');
        }}
      />
    </div>
  );
};

