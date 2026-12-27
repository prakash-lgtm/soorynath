import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  Shield,
  Radio,
  MapPin,
  Smartphone,
  Building2,
  UserCheck,
  ShieldAlert,
  Download,
  ArrowRight,
  Menu,
  X,
  WifiOff,
  BellRing,
  CalendarClock,
  CheckCircle2,
  Lock,
} from 'lucide-react';
import { SorynthLogo } from '../components/common/SorynthLogo';
import { SiteFooter } from '../components/layout/SiteFooter';
import { PrivacyConsentModal } from '../components/common/PrivacyConsentModal';
import { useAuth } from '../context/AuthContext';

const APK_DOWNLOAD_URL = (import.meta.env.VITE_APK_DOWNLOAD_URL || '').trim();

const FEATURES = [
  {
    icon: ShieldAlert,
    title: 'Citizen & Guest SOS Alerts',
    description:
      'Registered citizens and guest users can trigger emergency SOS alerts with category selection (Medical, Fire, Police, Coastal, and Natural Disaster).',
  },
  {
    icon: MapPin,
    title: 'GPS Location Capture',
    description:
      'Automatically attaches live smartphone GPS latitude, longitude, and accuracy metadata to every SOS distress request for rapid responder dispatch.',
  },
  {
    icon: WifiOff,
    title: 'Offline BLE, LoRa & DTN Relay',
    description:
      'When cellular data or Wi-Fi is unavailable, SOS packets queue locally and relay over Bluetooth Low Energy (BLE) to ESP32 LoRa nodes and gateways.',
  },
  {
    icon: BellRing,
    title: 'Real-Time Department Routing',
    description:
      'Incoming emergencies route automatically to the matching emergency department dashboard with live audio alerts and instant synchronization.',
  },
  {
    icon: UserCheck,
    title: 'Operator Assignment & Status Flow',
    description:
      'Department heads assign eligible operators, who acknowledge, mark in-action, and resolve incidents with full audit history.',
  },
  {
    icon: CalendarClock,
    title: 'Leave & Availability Control',
    description:
      'Approved operator leave automatically restricts assignments and operational access until leave expires or a cancellation request is approved.',
  },
];

const STAFF_PORTALS = [
  {
    id: 'admin',
    title: 'ADMIN Login',
    badge: 'Global Owner',
    icon: Shield,
    description:
      'Create and manage emergency departments, provision operators, monitor all SOS emergencies, review leave history, and inspect system analytics.',
    to: '/login?portal=admin',
  },
  {
    id: 'department',
    title: 'DEPARTMENT Login',
    badge: 'Department Scoped',
    icon: Building2,
    description:
      'Access department-isolated SOS alerts, assign eligible operators, manage department staff, and approve or reject operator leave requests.',
    to: '/login?portal=department',
  },
  {
    id: 'operator',
    title: 'OPERATOR Login',
    badge: 'Field Responder',
    icon: UserCheck,
    description:
      'View assigned emergencies, acknowledge and resolve active SOS incidents, update field status, and submit or cancel leave requests.',
    to: '/login?portal=operator',
  },
];

export const LandingPage: React.FC = () => {
  const { user, systemRole } = useAuth();
  const { hash } = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    if (hash) {
      const target = document.getElementById(hash.slice(1));
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
  }, [hash]);

  const activeDashboardPath =
    systemRole === 'SUPER_ADMIN'
      ? '/admin'
      : systemRole === 'DEPARTMENT'
      ? '/department'
      : systemRole === 'RESCUE_OPERATOR'
      ? '/operator'
      : null;

  const activeRoleLabel =
    systemRole === 'SUPER_ADMIN'
      ? 'Open Admin Dashboard'
      : systemRole === 'DEPARTMENT'
      ? 'Open Department Dashboard'
      : systemRole === 'RESCUE_OPERATOR'
      ? 'Open Operator Dashboard'
      : 'Staff Portal Login';

  return (
    <div className="min-h-screen bg-[#070E1B] text-white selection:bg-[#FF5500]/30 selection:text-white">
      {/* Sticky Navigation */}
      <header className="sticky top-0 z-40 border-b border-white/10 bg-[#070E1B]/90 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <a href="#top" className="flex items-center gap-3 shrink-0">
            <SorynthLogo variant="symbol" size="xs" showWordmark showTagline />
          </a>

          {/* Desktop Links */}
          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-300">
            <a href="#about" className="hover:text-white transition-colors">
              About
            </a>
            <a href="#features" className="hover:text-white transition-colors">
              Features
            </a>
            <a href="#download" className="hover:text-white transition-colors">
              Citizen App
            </a>
            <a href="#portals" className="hover:text-white transition-colors">
              Staff Portal
            </a>
          </nav>

          {/* Desktop Primary Action */}
          <div className="hidden md:flex items-center gap-3">
            <Link
              to={user && activeDashboardPath ? activeDashboardPath : '/login'}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#FF5500] hover:bg-[#E04B00] text-white text-xs font-bold shadow-[0_8px_22px_-6px_rgba(255,85,0,0.65)] transition-all active:scale-95"
            >
              <span>{user && activeDashboardPath ? activeRoleLabel : 'Staff Portal Login'}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          {/* Mobile Menu Toggle */}
          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            className="md:hidden p-2 rounded-lg border border-white/10 bg-[#0F1C36] text-slate-200 hover:text-white"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>

        {/* Mobile Menu */}
        {mobileMenuOpen && (
          <div className="md:hidden border-t border-white/10 bg-[#0B1426] px-4 py-4 space-y-3">
            <a
              href="#about"
              onClick={() => setMobileMenuOpen(false)}
              className="block py-2 text-sm font-medium text-slate-200 hover:text-white"
            >
              About SORYNTH
            </a>
            <a
              href="#features"
              onClick={() => setMobileMenuOpen(false)}
              className="block py-2 text-sm font-medium text-slate-200 hover:text-white"
            >
              Features
            </a>
            <a
              href="#download"
              onClick={() => setMobileMenuOpen(false)}
              className="block py-2 text-sm font-medium text-slate-200 hover:text-white"
            >
              Citizen Android App
            </a>
            <a
              href="#portals"
              onClick={() => setMobileMenuOpen(false)}
              className="block py-2 text-sm font-medium text-slate-200 hover:text-white"
            >
              Staff Portal Login
            </a>
            <Link
              to={user && activeDashboardPath ? activeDashboardPath : '/login'}
              onClick={() => setMobileMenuOpen(false)}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-[#FF5500] hover:bg-[#E04B00] text-white text-xs font-bold"
            >
              <span>{user && activeDashboardPath ? activeRoleLabel : 'Staff Portal Login'}</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        )}
      </header>

      {/* Hero Section */}
      <section id="top" className="relative overflow-hidden border-b border-white/10">
        <div className="absolute -top-24 left-1/2 -translate-x-1/2 w-[720px] h-[360px] bg-[#FF5500]/15 rounded-full blur-[140px] pointer-events-none" />
        <div className="absolute top-20 right-1/4 w-[420px] h-[280px] bg-[#22D3EE]/10 rounded-full blur-[130px] pointer-events-none" />

        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16 sm:py-24 lg:py-28">
          <div className="max-w-3xl">
            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full border border-[#FF5500]/40 bg-[#FF5500]/10 text-[#FF5500] text-xs font-bold uppercase tracking-wider mb-6">
              <Radio className="w-3.5 h-3.5" />
              <span>Signal Beyond Boundaries</span>
            </div>

            <h1 className="text-3xl sm:text-5xl lg:text-6xl font-extrabold tracking-tight text-white leading-[1.1]">
              Hybrid Internet &amp; LoRa Emergency SOS Dispatch Platform
            </h1>

            <p className="mt-6 text-base sm:text-lg text-slate-300 leading-relaxed max-w-2xl">
              SORYNTH connects citizens in distress with emergency departments and field operators
              over standard internet connectivity—and seamlessly falls back to Bluetooth Low Energy
              (BLE), ESP32 LoRa mesh, and Delay-Tolerant Networking when networks fail.
            </p>

            <div className="mt-8 flex flex-col sm:flex-row items-stretch sm:items-center gap-4">
              <a
                href="#download"
                className="inline-flex items-center justify-center gap-2.5 px-6 py-3.5 rounded-xl bg-[#FF5500] hover:bg-[#E04B00] text-white text-sm font-bold shadow-[0_10px_28px_-6px_rgba(255,85,0,0.65)] transition-all active:scale-95"
              >
                <Download className="w-4 h-4" />
                <span>Download Citizen Android App</span>
              </a>

              <Link
                to={user && activeDashboardPath ? activeDashboardPath : '/login'}
                className="inline-flex items-center justify-center gap-2.5 px-6 py-3.5 rounded-xl border border-white/20 bg-[#0F1C36] hover:bg-[#152544] text-white text-sm font-semibold transition-all"
              >
                <Lock className="w-4 h-4 text-[#FF5500]" />
                <span>{user && activeDashboardPath ? activeRoleLabel : 'Staff Portal Login'}</span>
              </Link>
            </div>

            <div className="mt-10 grid grid-cols-1 sm:grid-cols-3 gap-4 pt-8 border-t border-white/10">
              <div className="flex items-center gap-3">
                <CheckCircle2 className="w-4 h-4 text-[#FF5500] shrink-0" />
                <span className="text-xs sm:text-sm text-slate-300">
                  Citizens use the Android App only
                </span>
              </div>
              <div className="flex items-center gap-3">
                <CheckCircle2 className="w-4 h-4 text-[#FF5500] shrink-0" />
                <span className="text-xs sm:text-sm text-slate-300">
                  Department-isolated RLS security
                </span>
              </div>
              <div className="flex items-center gap-3">
                <CheckCircle2 className="w-4 h-4 text-[#FF5500] shrink-0" />
                <span className="text-xs sm:text-sm text-slate-300">
                  Online + Offline LoRa/BLE Mesh
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* About SORYNTH Section */}
      <section id="about" className="py-16 sm:py-20 bg-[#0B1426] border-b border-white/10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-7 space-y-5">
            <p className="text-xs font-bold uppercase tracking-widest text-[#FF5500]">
              About SORYNTH
            </p>
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
              Built for Zero-Signal Disasters &amp; Coordinated Departmental Response
            </h2>
            <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
              During floods, accidents, or telecom blackouts, traditional SOS applications fail
              when mobile data is unavailable. SORYNTH bridges that gap by pairing a Flutter
              Android application with portable ESP32 + LoRa transceivers over Bluetooth Low Energy
              and store-carry-forward Delay-Tolerant Networking.
            </p>
            <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
              On the command side, SORYNTH enforces a flat{' '}
              <span className="font-semibold text-white">
                ADMIN → DEPARTMENT → OPERATOR
              </span>{' '}
              hierarchy backed by Supabase Row-Level Security so each emergency department manages
              only its own emergencies, operators, and leave schedules.
            </p>
          </div>

          <div className="lg:col-span-5">
            <div className="rounded-2xl border border-white/10 bg-[#0F1C36] p-6 sm:p-8 space-y-5">
              <div className="flex items-center gap-3">
                <SorynthLogo variant="wordmark" size="sm" />
              </div>
              <div className="space-y-3 text-sm text-slate-300">
                <div className="p-3.5 rounded-xl bg-[#0B1426] border border-white/10">
                  <div className="font-semibold text-white text-xs uppercase tracking-wider mb-1">
                    1. Citizen Distress Signal
                  </div>
                  <p className="text-xs text-slate-300">
                    Citizen triggers SOS via Android app (direct HTTPS or offline BLE → LoRa mesh).
                  </p>
                </div>
                <div className="p-3.5 rounded-xl bg-[#0B1426] border border-white/10">
                  <div className="font-semibold text-white text-xs uppercase tracking-wider mb-1">
                    2. Department Dispatch
                  </div>
                  <p className="text-xs text-slate-300">
                    Alert routes to Coastal, Fire, Health, Police, or Disaster Management portal.
                  </p>
                </div>
                <div className="p-3.5 rounded-xl bg-[#0B1426] border border-white/10">
                  <div className="font-semibold text-white text-xs uppercase tracking-wider mb-1">
                    3. Operator Resolution
                  </div>
                  <p className="text-xs text-slate-300">
                    Assigned operator acknowledges, responds on-site, and resolves with audit trail.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Features Section */}
      <section id="features" className="py-16 sm:py-20 bg-[#070E1B] border-b border-white/10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl mb-12">
            <p className="text-xs font-bold uppercase tracking-widest text-[#FF5500]">
              Core Capabilities
            </p>
            <h2 className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-white">
              End-to-End Emergency Response Architecture
            </h2>
            <p className="mt-3 text-sm sm:text-base text-slate-300">
              Every module in SORYNTH is engineered for reliable distress delivery, strict
              departmental isolation, and real-time operational visibility.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {FEATURES.map((feature) => {
              const Icon = feature.icon;
              return (
                <div
                  key={feature.title}
                  className="rounded-2xl border border-white/10 bg-[#0F1C36] p-6 hover:border-[#FF5500]/50 transition-colors"
                >
                  <div className="w-11 h-11 rounded-xl bg-[#FF5500]/15 border border-[#FF5500]/30 text-[#FF5500] flex items-center justify-center mb-4">
                    <Icon className="w-5 h-5" />
                  </div>
                  <h3 className="text-base font-bold text-white">{feature.title}</h3>
                  <p className="mt-2 text-sm text-slate-300 leading-relaxed">
                    {feature.description}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Citizen Android App Download Section */}
      <section id="download" className="py-16 sm:py-20 bg-[#0B1426] border-b border-white/10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="rounded-3xl border border-white/15 bg-gradient-to-br from-[#0F1C36] to-[#070E1B] p-8 sm:p-12 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-8 space-y-4">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#FF5500]/15 border border-[#FF5500]/30 text-[#FF5500] text-xs font-bold uppercase tracking-wider">
                <Smartphone className="w-3.5 h-3.5" />
                <span>Citizen Mobile Application</span>
              </div>
              <h2 className="text-2xl sm:text-3xl font-bold text-white">
                Download SORYNTH for Android
              </h2>
              <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-2xl">
                Citizens use the SORYNTH Android app exclusively to send SOS alerts, share GPS
                coordinates, and relay emergency packets over BLE and LoRa. Citizen accounts do not
                have access to the web command dashboards.
              </p>
              <div className="flex flex-wrap gap-3 pt-1 text-xs text-slate-300">
                <span className="px-3 py-1.5 rounded-lg bg-[#0B1426] border border-white/10">
                  Android APK (Release Build)
                </span>
                <span className="px-3 py-1.5 rounded-lg bg-[#0B1426] border border-white/10">
                  Email, Google Sign-In &amp; Guest SOS
                </span>
                <span className="px-3 py-1.5 rounded-lg bg-[#0B1426] border border-white/10">
                  GPS + BLE + LoRa Mesh Support
                </span>
              </div>
            </div>

            <div className="lg:col-span-4 flex flex-col items-start lg:items-end justify-center gap-3">
              {APK_DOWNLOAD_URL ? (
                <a
                  href={APK_DOWNLOAD_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2.5 px-6 py-4 rounded-xl bg-[#FF5500] hover:bg-[#E04B00] text-white text-sm font-bold shadow-[0_10px_28px_-6px_rgba(255,85,0,0.65)] transition-all active:scale-95"
                >
                  <Download className="w-4 h-4" />
                  <span>Download Android APK</span>
                </a>
              ) : (
                <div className="w-full rounded-xl border border-amber-400/30 bg-amber-500/10 p-4 text-xs text-amber-200 leading-relaxed">
                  <div className="font-bold text-white mb-1">APK Download URL Not Configured</div>
                  Configure <code className="font-mono text-amber-300">VITE_APK_DOWNLOAD_URL</code>{' '}
                  in the deployment environment to link your hosted release APK.
                </div>
              )}
              <p className="text-[11px] text-slate-400">
                For citizen emergency use only. Staff must sign in via the Staff Portal below.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Staff Portal Login Section */}
      <section id="portals" className="py-16 sm:py-20 bg-[#070E1B]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl mb-12">
            <p className="text-xs font-bold uppercase tracking-widest text-[#FF5500]">
              Authorized Personnel Only
            </p>
            <h2 className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-white">
              Staff Portal Login
            </h2>
            <p className="mt-3 text-sm sm:text-base text-slate-300">
              Select your operational role to sign in. All credentials and workspace permissions are
              verified server-side through Supabase Authentication and Row-Level Security.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {STAFF_PORTALS.map((portal) => {
              const Icon = portal.icon;
              return (
                <div
                  key={portal.id}
                  className="rounded-2xl border border-white/10 bg-[#0F1C36] p-6 sm:p-7 flex flex-col justify-between hover:border-[#FF5500]/60 transition-all"
                >
                  <div>
                    <div className="flex items-center justify-between gap-3 mb-5">
                      <div className="w-11 h-11 rounded-xl bg-[#FF5500]/15 border border-[#FF5500]/30 text-[#FF5500] flex items-center justify-center">
                        <Icon className="w-5 h-5" />
                      </div>
                      <span className="px-2.5 py-1 rounded-full border border-white/15 bg-[#0B1426] text-[11px] font-semibold text-slate-300">
                        {portal.badge}
                      </span>
                    </div>

                    <h3 className="text-lg font-bold text-white">{portal.title}</h3>
                    <p className="mt-2.5 text-sm text-slate-300 leading-relaxed">
                      {portal.description}
                    </p>
                  </div>

                  <Link
                    to={portal.to}
                    className="mt-6 w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-[#FF5500] hover:bg-[#E04B00] text-white text-xs font-bold shadow-[0_8px_20px_-6px_rgba(255,85,0,0.55)] transition-all active:scale-95"
                  >
                    <span>Proceed to {portal.title}</span>
                    <ArrowRight className="w-4 h-4" />
                  </Link>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      <SiteFooter />
      <PrivacyConsentModal />
    </div>
  );
};
