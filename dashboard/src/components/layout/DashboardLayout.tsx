import React, { useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  Radio,
  Map as MapIcon,
  Shield,
  BarChart3,
  Settings,
  Users,
  Cpu,
  Wifi,
  UserCheck,
  Volume2,
  VolumeX,
  Sun,
  Moon,
  RefreshCw,
  LogOut,
  Menu,
  X,
  AlertTriangle,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useEmergencies } from '../../context/EmergencyContext';
import { useTheme } from '../../context/ThemeContext';
import { SorynthLogo } from '../common/SorynthLogo';

interface NavItem {
  to: string;
  label: string;
  icon: React.FC<{ className?: string }>;
  end?: boolean;
}

export const DashboardLayout: React.FC = () => {
  const {
    profile,
    isAdmin,
    employeeId,
    mustChangePassword,
    signOut,
  } = useAuth();
  const {
    kpis,
    isBackendConnected,
    errorMessage,
    soundAlertEnabled,
    isAlarmPlaying,
    isAudioBlocked,
    setSoundAlertEnabled,
    triggerTestAlarm,
    stopAlarm,
    unlockAudio,
    refreshAll,
  } = useEmergencies();
  const { isDark, toggleTheme } = useTheme();
  const navigate = useNavigate();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const adminNavItems: NavItem[] = [
    { to: '/admin', label: 'Overview', icon: LayoutDashboard, end: true },
    { to: '/admin/emergencies', label: 'Live Emergencies', icon: Radio },
    { to: '/admin/map', label: 'Tactical Map', icon: MapIcon },
    { to: '/admin/network', label: 'LoRa Relay Mesh', icon: Wifi },
    { to: '/admin/comms', label: 'Comm Monitor', icon: Cpu },
    { to: '/admin/teams', label: 'Rescue Teams', icon: Shield },
    { to: '/admin/operators', label: 'Operators', icon: Users },
    { to: '/admin/gateways', label: 'LoRa Gateways', icon: Cpu },
    { to: '/admin/analytics', label: 'Analytics', icon: BarChart3 },
    { to: '/admin/settings', label: 'Settings', icon: Settings },
    { to: '/admin/profile', label: 'Profile', icon: UserCheck },
  ];

  const operatorNavItems: NavItem[] = [
    { to: '/operator', label: 'Station Overview', icon: LayoutDashboard, end: true },
    { to: '/operator/emergencies', label: 'Live Emergencies', icon: Radio },
    { to: '/operator/map', label: 'Tactical Map', icon: MapIcon },
    { to: '/operator/teams', label: 'Rescue Teams', icon: Shield },
    { to: '/operator/profile', label: 'My Profile', icon: UserCheck },
  ];

  const navItems = isAdmin ? adminNavItems : operatorNavItems;
  const stationTitle = isAdmin
    ? 'Super Admin Mode'
    : `Station: ${employeeId || 'Active'}`;
  const sidebarBadge = isAdmin ? 'ADMIN' : 'OPERATOR';
  const profileRoute = isAdmin ? '/admin/profile' : '/operator/profile';

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshAll();
    } finally {
      setTimeout(() => setRefreshing(false), 350);
    }
  };

  const handleSignOut = async () => {
    await signOut();
    navigate('/login');
  };

  const renderSidebarBody = (onLinkClick?: () => void) => (
    <div className="flex flex-col h-full">
      {/* Brand header */}
      <div className="p-5 border-b border-black/[0.06] dark:border-cyan-400/10">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-3 min-w-0">
            <SorynthLogo size="sm" />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-sm font-extrabold tracking-[0.12em] text-slate-900 dark:text-white">
                  SORYNTH
                </span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[9px] font-bold tracking-wider uppercase ${
                    isAdmin
                      ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300 border border-amber-500/30'
                      : 'bg-cyan-500/15 text-sky-700 dark:text-[#48cae4] border border-cyan-500/30'
                  }`}
                >
                  {sidebarBadge}
                </span>
              </div>
              <p className="text-[9px] font-bold tracking-[0.14em] uppercase text-sky-600 dark:text-[#48cae4] truncate mt-0.5">
                SIGNAL BEYOND BOUNDARIES
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 font-medium truncate mt-0.5">
                {stationTitle}
              </p>
            </div>
          </div>
          {onLinkClick && (
            <button
              onClick={onLinkClick}
              className="lg:hidden p-1.5 rounded-full hover:bg-black/5 dark:hover:bg-white/10 text-slate-500 dark:text-white shrink-0"
              aria-label="Close navigation"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>
      </div>

      {/* Navigation items */}
      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isEmergencies = item.to.endsWith('/emergencies');
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              onClick={onLinkClick}
              className={({ isActive }) =>
                `flex items-center justify-between px-3.5 py-2.5 rounded-[14px] text-xs font-semibold transition-all ${
                  isActive
                    ? 'bg-gradient-to-r from-[#1463d9] to-[#0891b2] text-white shadow-ios-pill'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-black/[0.04] dark:hover:bg-cyan-400/[0.08] hover:text-slate-900 dark:hover:text-white'
                }`
              }
            >
              <div className="flex items-center gap-2.5">
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </div>
              {isEmergencies && kpis.activeEmergencies > 0 && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-ios-red text-white">
                  {kpis.activeEmergencies}
                </span>
              )}
            </NavLink>
          );
        })}
      </nav>

      {/* Station Status & Sign Out Footer */}
      <div className="p-4 border-t border-black/[0.06] dark:border-white/[0.08] space-y-3">
        <div className="p-3 rounded-[14px] bg-slate-100/90 dark:bg-white/[0.04] border border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between text-[11px]">
          <span className="text-slate-500 dark:text-ios-secondary font-medium">
            Supabase Realtime
          </span>
          <span
            className={`inline-flex items-center gap-1.5 font-semibold ${
              isBackendConnected ? 'text-ios-green' : 'text-ios-red'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                isBackendConnected ? 'bg-ios-green animate-pulse' : 'bg-ios-red'
              }`}
            />
            {isBackendConnected ? 'Live' : 'Offline'}
          </span>
        </div>

        <button
          onClick={() => {
            onLinkClick?.();
            navigate(profileRoute);
          }}
          className="w-full text-left p-2.5 rounded-[14px] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition-all flex items-center gap-2.5"
        >
          <div className="w-8 h-8 rounded-full bg-ios-blue/15 text-ios-blue flex items-center justify-center text-xs font-bold shrink-0">
            {(profile?.full_name?.[0] || 'S').toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
              {profile?.full_name || 'Command Operator'}
            </p>
            <p className="text-[10px] text-slate-500 dark:text-ios-secondary font-mono truncate">
              {employeeId || profile?.email}
            </p>
          </div>
        </button>

        <button
          onClick={handleSignOut}
          className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-[12px] bg-ios-red/10 hover:bg-ios-red/20 text-ios-red text-xs font-semibold border border-ios-red/25 transition-all"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>Sign Out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#f2f2f7] dark:bg-[#070d1a] text-slate-900 dark:text-white">
      {/* Desktop Left Sidebar (w-72 matches lg:pl-72 = 288px) */}
      <aside className="hidden lg:flex lg:flex-col lg:w-72 lg:fixed lg:inset-y-0 lg:left-0 z-30 bg-white/90 dark:bg-[#0b132b]/95 backdrop-blur-2xl border-r border-black/[0.08] dark:border-cyan-400/12">
        {renderSidebarBody()}
      </aside>

      {/* Mobile Drawer Navigation */}
      {mobileMenuOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-sm"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative w-72 max-w-[85vw] bg-white dark:bg-[#0b132b] h-full shadow-2xl border-r border-cyan-400/15 z-10">
            {renderSidebarBody(() => setMobileMenuOpen(false))}
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="lg:pl-72 flex flex-col min-h-screen">
        {/* Top Command Header */}
        <header className="sticky top-0 z-20 bg-white/85 dark:bg-[#070d1a]/85 backdrop-blur-xl border-b border-black/[0.06] dark:border-cyan-400/12 px-4 md:px-6 lg:px-8 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-xl bg-slate-100 dark:bg-[#102438] border border-black/[0.06] dark:border-cyan-400/15 text-slate-700 dark:text-white shrink-0"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="lg:hidden flex items-center gap-2 min-w-0">
              <SorynthLogo size="xs" />
              <span className="text-xs font-extrabold tracking-[0.12em] text-slate-900 dark:text-white truncate">
                SORYNTH
              </span>
            </div>
            <div className="hidden sm:flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-300">
              <span className="w-2 h-2 rounded-full bg-ios-red animate-pulse" />
              <span>Active SOS Alerts:</span>
              <span className="font-bold text-slate-900 dark:text-white tabular-nums">
                {kpis.activeEmergencies}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {isAudioBlocked && (
              <button
                onClick={() => void unlockAudio()}
                title="Click to unlock browser audio playback for SOS sirens"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-ios-orange/15 border border-ios-orange/35 text-amber-600 dark:text-amber-300 text-[11px] font-bold animate-pulse transition-all hover:bg-ios-orange/25"
              >
                <Volume2 className="w-3.5 h-3.5" />
                <span>Enable Audio</span>
              </button>
            )}

            {isAlarmPlaying ? (
              <button
                onClick={stopAlarm}
                title="Silence active SOS siren"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-ios-red text-white text-[11px] font-bold shadow-sm animate-pulse transition-all hover:opacity-90 active:scale-95"
              >
                <VolumeX className="w-3.5 h-3.5" />
                <span>Stop Siren</span>
              </button>
            ) : (
              <button
                onClick={() => void triggerTestAlarm()}
                title="Test SOS Audio Siren"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full bg-slate-100 dark:bg-white/[0.06] hover:bg-ios-red/10 hover:text-ios-red border border-black/[0.06] dark:border-white/[0.08] text-slate-600 dark:text-ios-secondary text-[11px] font-semibold transition-all active:scale-95"
              >
                <Radio className="w-3.5 h-3.5 text-ios-red" />
                <span className="hidden sm:inline">Test SOS</span>
              </button>
            )}

            <button
              onClick={() => setSoundAlertEnabled(!soundAlertEnabled)}
              title={soundAlertEnabled ? 'Mute Auto SOS Siren' : 'Enable Auto SOS Siren'}
              className={`p-2 rounded-full border text-xs font-medium transition-all ${
                soundAlertEnabled
                  ? 'bg-ios-blue/15 border-ios-blue/30 text-ios-blue'
                  : 'bg-slate-100 dark:bg-white/[0.06] border-black/[0.06] dark:border-white/[0.08] text-slate-500 dark:text-ios-secondary'
              }`}
            >
              {soundAlertEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>

            <button
              onClick={toggleTheme}
              title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              className="p-2 rounded-full bg-slate-100 dark:bg-white/[0.06] border border-black/[0.06] dark:border-white/[0.08] text-slate-600 dark:text-ios-secondary hover:text-slate-900 dark:hover:text-white transition-all"
            >
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <button
              onClick={handleRefresh}
              title="Refresh Telemetry & Emergencies"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-slate-100 dark:bg-white/[0.08] hover:bg-slate-200 dark:hover:bg-white/[0.14] border border-black/[0.06] dark:border-white/[0.08] text-xs font-semibold text-slate-700 dark:text-white transition-all active:scale-95"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Sync</span>
            </button>
          </div>
        </header>

        {/* System / Security Notices */}
        <main className="flex-1 p-4 md:p-6 lg:p-8 space-y-5">
          {mustChangePassword && (
            <div className="p-3.5 rounded-[16px] bg-ios-orange/15 border border-ios-orange/35 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2.5 text-amber-800 dark:text-amber-300 font-medium">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>
                  Temporary credentials active. Please update your password on your Profile page.
                </span>
              </div>
              <button
                onClick={() => navigate(profileRoute)}
                className="px-3 py-1 rounded-full bg-ios-orange text-white font-semibold hover:opacity-90"
              >
                Update Password
              </button>
            </div>
          )}

          {errorMessage && (
            <div className="p-3.5 rounded-[16px] bg-ios-red/15 border border-ios-red/35 text-xs text-ios-red font-medium flex items-center justify-between gap-3">
              <span>{errorMessage}</span>
              <button
                onClick={handleRefresh}
                className="px-3 py-1 rounded-full bg-ios-red text-white font-semibold"
              >
                Retry
              </button>
            </div>
          )}

          <Outlet />
        </main>
      </div>
    </div>
  );
};
