import React, { useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowUp,
  Lock,
  ShieldCheck,
  SlidersHorizontal,
  Database,
  Server,
  Eye,
  Clock,
  Globe,
  Cookie,
  UserCheck,
  FileText,
  Accessibility,
  Mail,
} from 'lucide-react';
import { SorynthLogo } from '../components/common/SorynthLogo';
import { SiteFooter } from '../components/layout/SiteFooter';
import { PrivacyConsentModal, openPrivacyPreferencesModal } from '../components/common/PrivacyConsentModal';

export const POLICY_TOC = [
  { id: 'information-collected', label: '1. Information We Collect', icon: Database },
  { id: 'how-we-use', label: '2. How We Use Information', icon: Eye },
  { id: 'data-protection', label: '3. Data Protection', icon: ShieldCheck },
  { id: 'data-retention', label: '4. Data Retention', icon: Clock },
  { id: 'third-party', label: '5. Third-Party Services', icon: Server },
  { id: 'cookies', label: '6. Cookies & Local Storage', icon: Cookie },
  { id: 'privacy-rights', label: '7. User Privacy Rights', icon: UserCheck },
  { id: 'terms', label: '8. Terms & Conditions', icon: FileText },
  { id: 'accessibility', label: '9. Accessibility Statement', icon: Accessibility },
  { id: 'contact', label: '10. Contact Information', icon: Mail },
];

export const PrivacyPolicyPage: React.FC = () => {
  const { hash } = useLocation();

  useEffect(() => {
    if (hash) {
      const target = document.getElementById(hash.slice(1));
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
      }
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [hash]);

  const scrollToTop = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div id="top" className="min-h-screen bg-[#0B1426] text-white flex flex-col">
      {/* Sticky Header */}
      <header className="sticky top-0 z-40 border-b border-white/10 bg-[#0B1426]/90 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-2 sm:gap-4">
          <Link to="/" className="flex items-center shrink-0">
            <span className="sm:hidden">
              <SorynthLogo variant="symbol" size="xs" showWordmark />
            </span>
            <span className="hidden sm:inline-flex">
              <SorynthLogo variant="symbol" size="xs" showWordmark showTagline />
            </span>
          </Link>

          <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
            <Link
              to="/"
              className="whitespace-nowrap inline-flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3.5 py-1.5 sm:py-2 rounded-xl border border-white/15 bg-[#101D33] hover:bg-[#152544] text-[11px] sm:text-xs font-semibold text-slate-200 hover:text-white transition-all motion-reduce:transition-none"
            >
              <ArrowLeft className="w-3 sm:w-3.5 h-3 sm:h-3.5 text-[#FF5500] shrink-0" />
              <span>Official Portal</span>
            </Link>
            <Link
              to="/login"
              className="whitespace-nowrap inline-flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-4 py-1.5 sm:py-2 rounded-xl bg-[#FF5500] hover:bg-[#E04B00] text-white text-[11px] sm:text-xs font-bold shadow-[0_8px_20px_-6px_rgba(255,85,0,0.6)] transition-all motion-reduce:transition-none"
            >
              <Lock className="w-3 sm:w-3.5 h-3 sm:h-3.5 shrink-0" />
              <span>Staff Login</span>
            </Link>
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <section className="relative overflow-hidden border-b border-white/10 bg-gradient-to-br from-[#0B1426] via-[#101D33] to-[#070E1B]">
        <div className="absolute -top-24 right-1/4 w-[420px] h-[260px] bg-[#22D3EE]/10 rounded-full blur-[130px] pointer-events-none" />
        <div className="absolute bottom-0 left-1/4 w-[360px] h-[200px] bg-[#FF5500]/10 rounded-full blur-[120px] pointer-events-none" />

        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-16 flex flex-col md:flex-row md:items-center md:justify-between gap-8">
          <div className="max-w-2xl space-y-4">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#FF5500]/15 border border-[#FF5500]/35 text-[#FF5500] text-xs font-bold uppercase tracking-wider">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>SORYNTH Legal &amp; Privacy</span>
            </div>
            <h1 className="text-3xl sm:text-4xl lg:text-5xl font-extrabold tracking-tight text-white">
              Privacy Policy
            </h1>
            <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
              How SORYNTH – SIGNAL BEYOND BOUNDARIES handles emergency SOS data, staff portal
              credentials, and browser storage preferences.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <span className="px-3 py-1.5 rounded-lg bg-[#0B1426] border border-white/10 text-xs text-slate-300">
                Last Updated: [Placeholder: Insert Effective Date]
              </span>
              <button
                type="button"
                onClick={openPrivacyPreferencesModal}
                className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg bg-[#101D33] border border-[#22D3EE]/35 hover:border-[#FF5500]/60 text-xs font-semibold text-[#22D3EE] hover:text-white transition-all motion-reduce:transition-none"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>Manage Privacy Preferences</span>
              </button>
            </div>
          </div>

          <div className="hidden md:flex items-center justify-center shrink-0">
            <div className="w-28 h-28 rounded-3xl border border-[#22D3EE]/30 bg-gradient-to-br from-[#FF5500]/15 to-[#22D3EE]/15 flex items-center justify-center shadow-2xl">
              <ShieldCheck className="w-14 h-14 text-[#FF5500]" />
            </div>
          </div>
        </div>
      </section>

      {/* Content + Sticky Table of Contents */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-16">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-start">
          {/* Table of Contents */}
          <aside className="lg:col-span-4 lg:sticky lg:top-24">
            <nav
              aria-label="Privacy Policy Table of Contents"
              className="rounded-2xl border border-white/10 bg-[#101D33] p-5 sm:p-6 space-y-4"
            >
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#FF5500]">
                <Globe className="w-3.5 h-3.5" />
                <span>Table of Contents</span>
              </div>
              <ul className="space-y-1.5">
                {POLICY_TOC.map((item) => {
                  const Icon = item.icon;
                  const isActive = hash === `#${item.id}`;
                  return (
                    <li key={item.id}>
                      <a
                        href={`#${item.id}`}
                        className={`flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs sm:text-sm font-medium transition-colors motion-reduce:transition-none ${
                          isActive
                            ? 'bg-[#FF5500]/15 text-white border border-[#FF5500]/40'
                            : 'text-slate-300 hover:text-white hover:bg-white/5'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5 text-[#22D3EE] shrink-0" />
                        <span>{item.label}</span>
                      </a>
                    </li>
                  );
                })}
              </ul>
            </nav>
          </aside>

          {/* Policy Sections */}
          <div className="lg:col-span-8 space-y-6">
            <section
              id="information-collected"
              className="scroll-mt-24 rounded-2xl border border-white/10 bg-[#101D33] p-6 sm:p-8 space-y-3"
            >
              <h2 className="text-lg sm:text-xl font-bold text-white">
                1. Information We Collect
              </h2>
              <p className="text-sm text-slate-300 leading-relaxed">
                SORYNTH collects only the operational data necessary for emergency SOS transmission
                and authorized departmental dispatch:
              </p>
              <ul className="list-disc pl-5 space-y-2 text-sm text-slate-300 leading-relaxed">
                <li>
                  <strong className="text-white">Citizen Mobile App:</strong> Emergency category,
                  optional distress message or contact details, and GPS coordinates (latitude,
                  longitude, and accuracy) submitted during an SOS request, plus registration email
                  and name when using a registered account.
                </li>
                <li>
                  <strong className="text-white">Staff Web Portal:</strong> Official staff email,
                  name, department assignment, emergency dispatch updates, and leave request
                  records for ADMIN, Department, and Operator accounts.
                </li>
                <li>
                  <strong className="text-white">Browser Storage:</strong> Essential authentication
                  session tokens and your saved privacy consent preferences.
                </li>
              </ul>
            </section>

            <section
              id="how-we-use"
              className="scroll-mt-24 rounded-2xl border border-white/10 bg-[#101D33] p-6 sm:p-8 space-y-3"
            >
              <h2 className="text-lg sm:text-xl font-bold text-white">
                2. How We Use Information
              </h2>
              <p className="text-sm text-slate-300 leading-relaxed">
                Collected information is used strictly to deliver SOS alerts (over internet or via
                BLE, ESP32 LoRa mesh, and DTN relay), route incidents to the matching emergency
                department, assign eligible operators, track incident status, and enforce
                role-based access control.
              </p>
            </section>

            <section
              id="data-protection"
              className="scroll-mt-24 rounded-2xl border border-white/10 bg-[#101D33] p-6 sm:p-8 space-y-3"
            >
              <h2 className="text-lg sm:text-xl font-bold text-white">3. Data Protection</h2>
              <p className="text-sm text-slate-300 leading-relaxed">
                SORYNTH enforces authentication and Row-Level Security (RLS) policies in Supabase so
                departments can access only their own emergencies and operators, operators access
                only authorized operational records, and citizen accounts cannot access staff
                dashboards.
              </p>
            </section>

            <section
              id="data-retention"
              className="scroll-mt-24 rounded-2xl border border-white/10 bg-[#101D33] p-6 sm:p-8 space-y-3"
            >
              <h2 className="text-lg sm:text-xl font-bold text-white">4. Data Retention</h2>
              <p className="text-sm text-slate-300 leading-relaxed">
                Emergency incident logs, audit records, and staff records are stored in the backend
                database for operational traceability.{' '}
                <span className="text-[#22D3EE]">
                  [Placeholder: Specify exact institutional retention duration and archival schedule.]
                </span>
              </p>
            </section>

            <section
              id="third-party"
              className="scroll-mt-24 rounded-2xl border border-white/10 bg-[#101D33] p-6 sm:p-8 space-y-3"
            >
              <h2 className="text-lg sm:text-xl font-bold text-white">5. Third-Party Services</h2>
              <p className="text-sm text-slate-300 leading-relaxed">
                SORYNTH uses Supabase for authentication, PostgreSQL storage, Realtime updates, and
                Edge Functions, as well as map tile providers inside the tactical dashboard map.{' '}
                <span className="text-[#22D3EE]">
                  [Placeholder: List any additional hosting or OAuth provider disclosures applicable
                  to your deployment.]
                </span>
              </p>
            </section>

            <section
              id="cookies"
              className="scroll-mt-24 rounded-2xl border border-white/10 bg-[#101D33] p-6 sm:p-8 space-y-4"
            >
              <h2 className="text-lg sm:text-xl font-bold text-white">
                6. Cookies &amp; Local Storage
              </h2>
              <p className="text-sm text-slate-300 leading-relaxed">
                Essential storage is always active to maintain Supabase authentication sessions and
                store your privacy consent decision. Optional categories (Interface Preferences and
                Service Diagnostics) remain disabled until you explicitly consent. SORYNTH does not
                use third-party advertising or cross-site tracking cookies.
              </p>
              <button
                type="button"
                onClick={openPrivacyPreferencesModal}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#FF5500] hover:bg-[#E04B00] text-white text-xs font-bold shadow-[0_8px_20px_-6px_rgba(255,85,0,0.6)] transition-all motion-reduce:transition-none"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>Customize Privacy Preferences</span>
              </button>
            </section>

            <section
              id="privacy-rights"
              className="scroll-mt-24 rounded-2xl border border-white/10 bg-[#101D33] p-6 sm:p-8 space-y-3"
            >
              <h2 className="text-lg sm:text-xl font-bold text-white">7. User Privacy Rights</h2>
              <p className="text-sm text-slate-300 leading-relaxed">
                You can review or change your optional browser storage preferences at any time via
                Privacy Preferences.{' '}
                <span className="text-[#22D3EE]">
                  [Placeholder: Insert applicable access, correction, and deletion request
                  procedures for your organization or jurisdiction.]
                </span>
              </p>
            </section>

            <section
              id="terms"
              className="scroll-mt-24 rounded-2xl border border-white/10 bg-[#101D33] p-6 sm:p-8 space-y-3"
            >
              <h2 className="text-lg sm:text-xl font-bold text-white">8. Terms &amp; Conditions</h2>
              <p className="text-sm text-slate-300 leading-relaxed">
                The Staff Web Portal is restricted to authorized ADMIN, Department, and Operator
                accounts.{' '}
                <span className="text-[#22D3EE]">
                  [Placeholder: Insert institutional acceptable-use and emergency service disclaimer
                  terms.]
                </span>
              </p>
            </section>

            <section
              id="accessibility"
              className="scroll-mt-24 rounded-2xl border border-white/10 bg-[#101D33] p-6 sm:p-8 space-y-3"
            >
              <h2 className="text-lg sm:text-xl font-bold text-white">
                9. Accessibility Statement
              </h2>
              <p className="text-sm text-slate-300 leading-relaxed">
                SORYNTH is built with high-contrast Midnight Navy, Orange, and White interfaces,
                keyboard-accessible controls, reduced-motion support, and responsive layouts across
                desktop, tablet, and mobile devices.{' '}
                <span className="text-[#22D3EE]">
                  [Placeholder: Insert accessibility feedback contact and conformance target.]
                </span>
              </p>
            </section>

            <section
              id="contact"
              className="scroll-mt-24 rounded-2xl border border-white/10 bg-[#101D33] p-6 sm:p-8 space-y-3"
            >
              <h2 className="text-lg sm:text-xl font-bold text-white">10. Contact Information</h2>
              <p className="text-sm text-slate-300 leading-relaxed">
                For privacy inquiries or operational support, contact the SORYNTH administrator:
              </p>
              <div className="rounded-xl bg-[#0B1426] border border-white/10 p-4 text-sm text-[#22D3EE] space-y-1">
                <p>[Placeholder: Official Contact Email — e.g., admin@example.org]</p>
                <p>[Placeholder: Institution / Department Address]</p>
              </div>
            </section>

            {/* Back to Top */}
            <div className="pt-2 flex justify-end">
              <button
                type="button"
                onClick={scrollToTop}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-white/15 bg-[#101D33] hover:border-[#FF5500]/60 text-xs font-semibold text-slate-200 hover:text-white transition-all motion-reduce:transition-none"
              >
                <ArrowUp className="w-3.5 h-3.5 text-[#FF5500]" />
                <span>Back to Top</span>
              </button>
            </div>
          </div>
        </div>
      </main>

      <SiteFooter />
      <PrivacyConsentModal />
    </div>
  );
};
