import React, { useState, useEffect } from 'react';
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
  Building2,
  CalendarClock,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useEmergencies } from '../../context/EmergencyContext';
import { useTheme } from '../../context/ThemeContext';
import { EmergencyService } from '../../services/emergencyService';
import { SorynthLogo } from '../common/SorynthLogo';

interface NavItem {
  to: string;
  label: string;
  icon: React.FC<{ className?: string }>;
  end?: boolean;
  section?: string;
}

export const DashboardLayout: React.FC = () => {
  const {
    profile,
    isAdmin,
    isDepartment,
    isOnApprovedLeave,
    departmentName,
    employeeId,
    mustChangePassword,
    signOut,
  } = useAuth();
  const {
    emergencies,
    kpis,
    isBackendConnected,
    errorMessage,
    soundAlertEnabled,
    isAlarmPlaying,
    isAudioBlocked,
    latestAlertEmergency,
    dismissAlertNotification,
    setSelectedEmergency,
    setSoundAlertEnabled,
    triggerTestAlarm,
    stopAlarm,
    unlockAudio,
    refreshAll,
  } = useEmergencies();
  const { isDark, toggleTheme } = useTheme();
  const navigate = useNavigate();

  // Operator live presence heartbeat (every 30s while tab is visible & NOT on approved leave)
  useEffect(() => {
    if (!profile?.id || isAdmin || isDepartment || isOnApprovedLeave) return;

    const ping = () => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void EmergencyService.sendHeartbeat();
    };

    ping();
    const timer = window.setInterval(ping, 30000);
    const onVis = () => {
      if (!document.hidden) ping();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [profile?.id, isAdmin, isDepartment, isOnApprovedLeave]);

  const unassignedUrgentCount =
    isAdmin || isDepartment
      ? emergencies.filter(
          (e) =>
            e.assignment_state === 'NO_ELIGIBLE_OPERATOR' &&
            e.status !== 'RESOLVED' &&
            e.status !== 'CANCELLED'
        ).length
      : 0;

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const adminNavItems: NavItem[] = [
    { to: '/admin', label: 'Overview', icon: LayoutDashboard, end: true, section: 'Command Operations' },
    { to: '/admin/emergencies', label: 'Live Emergencies', icon: Radio, section: 'Command Operations' },
    { to: '/admin/map', label: 'Tactical Map', icon: MapIcon, section: 'Command Operations' },
    { to: '/admin/network', label: 'LoRa Relay Mesh', icon: Wifi, section: 'Field & Infrastructure' },
    { to: '/admin/comms', label: 'Comm Monitor', icon: Cpu, section: 'Field & Infrastructure' },
    { to: '/admin/teams', label: 'Rescue Teams', icon: Shield, section: 'Field & Infrastructure' },
    { to: '/admin/gateways', label: 'LoRa Gateways', icon: Cpu, section: 'Field & Infrastructure' },
    { to: '/admin/departments', label: 'Departments', icon: Building2, section: 'Administration' },
    { to: '/admin/operators', label: 'Operators', icon: Users, section: 'Administration' },
    { to: '/admin/leaves', label: 'Leave Management', icon: CalendarClock, section: 'Administration' },
    { to: '/admin/analytics', label: 'Analytics', icon: BarChart3, section: 'Administration' },
    { to: '/admin/settings', label: 'Settings', icon: Settings, section: 'Administration' },
    { to: '/admin/profile', label: 'Profile', icon: UserCheck, section: 'Administration' },
  ];

  const departmentNavItems: NavItem[] = [
    { to: '/department', label: 'Department Overview', icon: LayoutDashboard, end: true, section: 'Department Command' },
    { to: '/department/operators', label: 'Department Operators', icon: Users, section: 'Department Command' },
    { to: '/department/leaves', label: 'Leave Management', icon: CalendarClock, section: 'Department Command' },
    { to: '/department/emergencies', label: 'Live Emergencies', icon: Radio, section: 'Operations' },
    { to: '/department/map', label: 'Tactical Map', icon: MapIcon, section: 'Operations' },
    { to: '/department/profile', label: 'Profile', icon: UserCheck, section: 'Operations' },
  ];

  const operatorNavItems: NavItem[] = isOnApprovedLeave
    ? [
        { to: '/operator/leave-status', label: 'Leave Status', icon: CalendarClock, section: 'Approved Leave' },
      ]
    : [
        { to: '/operator', label: 'Overview', icon: LayoutDashboard, end: true, section: 'Operations' },
        { to: '/operator/emergencies', label: 'Live Emergencies', icon: Radio, section: 'Operations' },
        { to: '/operator/map', label: 'Tactical Map', icon: MapIcon, section: 'Operations' },
        { to: '/operator/teams', label: 'Rescue Teams', icon: Shield, section: 'Operations' },
        { to: '/operator/leaves', label: 'My Leaves', icon: CalendarClock, section: 'Personnel' },
        { to: '/operator/profile', label: 'My Profile', icon: UserCheck, section: 'Personnel' },
      ];

  const navItems = isAdmin
    ? adminNavItems
    : isDepartment
    ? departmentNavItems
    : operatorNavItems;
  const stationTitle = isAdmin
    ? 'Super Admin Mode'
    : isDepartment
    ? `Dept: ${departmentName || 'Active'}`
    : `${departmentName ? `${departmentName} • ` : ''}${employeeId || 'Active'}`;
  const sidebarBadge = isAdmin ? 'ADMIN' : isDepartment ? 'DEPARTMENT' : 'OPERATOR';
  const profileRoute = isAdmin
    ? '/admin/profile'
    : isDepartment
    ? '/department/profile'
    : '/operator/profile';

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
    <div className="flex flex-col h-full bg-white dark:bg-[#0B1426]">
      {/* Brand header */}
      <div className="p-5 border-b border-black/[0.06] dark:border-cyan-400/15 bg-slate-50/70 dark:bg-[#070E1B]/60">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-3 min-w-0">
            <SorynthLogo size="sm" />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-sm font-extrabold tracking-[0.16em] text-slate-900 dark:text-white">
                  SORYNTH
                </span>
                <span
                  className={`px-2 py-0.5 rounded-md text-[9px] font-extrabold tracking-wider uppercase ${
                    isAdmin
                      ? 'bg-[#FF5500]/15 text-[#FF5500] border border-[#FF5500]/40'
                      : isDepartment
                      ? 'bg-cyan-500/15 text-sky-700 dark:text-[#22D3EE] border border-cyan-500/35'
                      : 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/35'
                  }`}
                >
                  {sidebarBadge}
                </span>
              </div>
              <p className="text-[9px] font-bold tracking-[0.18em] uppercase text-[#FF5500] dark:text-[#22D3EE] truncate mt-1">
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

      {/* Grouped Navigation Items */}
      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
        {navItems.map((item, idx) => {
          const Icon = item.icon;
          const isEmergencies = item.to.endsWith('/emergencies');
          const showSectionHeader =
            item.section && (idx === 0 || navItems[idx - 1]?.section !== item.section);

          return (
            <React.Fragment key={item.to}>
              {showSectionHeader && (
                <div className="px-3 pt-3 pb-1 text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400 dark:text-cyan-300/60">
                  {item.section}
                </div>
              )}
              <NavLink
                to={item.to}
                end={item.end}
                onClick={onLinkClick}
                className={({ isActive }) =>
                  `flex items-center justify-between px-3.5 py-2.5 rounded-xl text-xs font-semibold transition-all ${
                    isActive
                      ? 'bg-[#FF5500] text-white shadow-[0_6px_18px_-4px_rgba(255,85,0,0.55)]'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-black/[0.04] dark:hover:bg-[#152544] hover:text-slate-900 dark:hover:text-white'
                  }`
                }
              >
                <div className="flex items-center gap-2.5">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </div>
                {isEmergencies && kpis.activeEmergencies > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#FF5500] text-white ring-1 ring-white/30">
                    {kpis.activeEmergencies}
                  </span>
                )}
              </NavLink>
            </React.Fragment>
          );
        })}
      </nav>

      {/* Command Status & User Profile Footer */}
      <div className="p-4 border-t border-black/[0.06] dark:border-cyan-400/15 bg-slate-50/60 dark:bg-[#070E1B]/50 space-y-3">
        <div className="p-3 rounded-xl bg-slate-100/90 dark:bg-[#0F1C36] border border-black/[0.06] dark:border-cyan-400/15 flex items-center justify-between text-[11px]">
          <span className="text-slate-500 dark:text-slate-300 font-medium">
            Realtime Telemetry
          </span>
          <span
            className={`inline-flex items-center gap-1.5 font-bold ${
              isBackendConnected ? 'text-cyan-500 dark:text-[#22D3EE]' : 'text-[#FF5500]'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                isBackendConnected ? 'bg-[#22D3EE] animate-pulse' : 'bg-[#FF5500]'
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
          className="w-full text-left p-2.5 rounded-xl bg-white/70 dark:bg-[#0F1C36]/80 hover:bg-white dark:hover:bg-[#152544] border border-black/[0.05] dark:border-cyan-400/15 transition-all flex items-center gap-2.5"
        >
          <div className="w-8 h-8 rounded-lg bg-[#FF5500]/15 border border-[#FF5500]/35 text-[#FF5500] flex items-center justify-center text-xs font-extrabold shrink-0">
            {(profile?.full_name?.[0] || 'S').toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
              {profile?.full_name || 'Command Operator'}
            </p>
            <p className="text-[10px] text-slate-500 dark:text-slate-400 font-mono truncate">
              {employeeId || profile?.email}
            </p>
          </div>
        </button>

        <button
          onClick={handleSignOut}
          className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-xl bg-[#FF5500]/10 hover:bg-[#FF5500]/20 text-[#FF5500] text-xs font-bold border border-[#FF5500]/30 transition-all"
        >
          <LogOut className="w-3.5 h-3.5" />
          <span>Sign Out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#f2f2f7] dark:bg-[#0B1426] text-slate-900 dark:text-white">
      {/* Desktop Left Sidebar (w-72 matches lg:pl-72 = 288px) */}
      <aside className="hidden lg:flex lg:flex-col lg:w-72 lg:fixed lg:inset-y-0 lg:left-0 z-30 bg-white dark:bg-[#0B1426] border-r border-black/[0.08] dark:border-cyan-400/15">
        {renderSidebarBody()}
      </aside>

      {/* Mobile Drawer Navigation */}
      {mobileMenuOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-black/65 backdrop-blur-sm"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative w-72 max-w-[85vw] bg-white dark:bg-[#0B1426] h-full shadow-2xl border-r border-cyan-400/20 z-10">
            {renderSidebarBody(() => setMobileMenuOpen(false))}
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="lg:pl-72 flex flex-col min-h-screen">
        {/* Top Command Header */}
        <header className="sticky top-0 z-20 bg-white/85 dark:bg-[#070E1B]/90 backdrop-blur-xl border-b border-black/[0.06] dark:border-cyan-400/15 px-4 md:px-6 lg:px-8 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-xl bg-slate-100 dark:bg-[#0F1C36] border border-black/[0.06] dark:border-cyan-400/20 text-slate-700 dark:text-white shrink-0"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="lg:hidden flex items-center gap-2 min-w-0">
              <SorynthLogo size="xs" />
              <span className="text-xs font-extrabold tracking-[0.14em] text-slate-900 dark:text-white truncate">
                SORYNTH
              </span>
            </div>
            {!isOnApprovedLeave && (
              <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-full bg-[#FF5500]/10 border border-[#FF5500]/30 text-xs font-semibold text-slate-700 dark:text-white">
                <span className="w-2 h-2 rounded-full bg-[#FF5500] animate-pulse" />
                <span>Active SOS Alerts:</span>
                <span className="font-extrabold text-[#FF5500] tabular-nums">
                  {kpis.activeEmergencies}
                </span>
              </div>
            )}
            {unassignedUrgentCount > 0 && (
              <button
                type="button"
                onClick={() => navigate(isAdmin ? '/admin/emergencies' : '/department/emergencies')}
                className="hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-red-500/15 border border-red-500/40 text-red-500 dark:text-red-300 text-[11px] font-extrabold animate-pulse"
                title="No eligible operator available — manual assignment required"
              >
                <span>URGENT: {unassignedUrgentCount} Unassigned SOS</span>
              </button>
            )}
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

        {/* Visual Live SOS Notification Banner (hidden for operators on approved leave) */}
        {!isOnApprovedLeave && latestAlertEmergency && (
          <div className="mx-4 md:mx-6 lg:mx-8 mt-4 p-3.5 rounded-2xl bg-[#FF5500]/15 border border-[#FF5500]/45 flex flex-wrap items-center justify-between gap-3 shadow-lg">
            <div className="flex items-center gap-3">
              <span className="w-3 h-3 rounded-full bg-[#FF5500] animate-ping shrink-0" />
              <div className="text-xs">
                <p className="font-extrabold text-slate-900 dark:text-white">
                  NEW SOS ALERT: {latestAlertEmergency.emergency_code} ({latestAlertEmergency.emergency_type})
                </p>
                <p className="text-[11px] text-slate-600 dark:text-slate-300">
                  {latestAlertEmergency.sender_name || 'Citizen SOS'} • {latestAlertEmergency.custom_message || 'Immediate rescue response requested'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {isAudioBlocked && (
                <button
                  type="button"
                  onClick={() => void unlockAudio()}
                  className="px-3 py-1.5 rounded-xl bg-amber-500 text-black text-[11px] font-extrabold"
                >
                  Enable Emergency Sound
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setSelectedEmergency(latestAlertEmergency);
                  navigate(isAdmin ? '/admin/emergencies' : isDepartment ? '/department/emergencies' : '/operator/emergencies');
                }}
                className="px-3 py-1.5 rounded-xl bg-[#FF5500] text-white text-[11px] font-bold"
              >
                Open Incident
              </button>
              <button
                type="button"
                onClick={dismissAlertNotification}
                className="px-2.5 py-1.5 rounded-xl bg-black/10 dark:bg-white/10 text-xs font-semibold text-slate-700 dark:text-white"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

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
