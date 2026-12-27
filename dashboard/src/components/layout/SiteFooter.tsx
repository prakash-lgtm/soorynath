import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, ExternalLink, ShieldCheck, SlidersHorizontal } from 'lucide-react';
import { SorynthLogo } from '../common/SorynthLogo';
import { openPrivacyPreferencesModal } from '../common/PrivacyConsentModal';

export interface FooterNavItem {
  label: string;
  to: string;
  note?: string;
}

export interface FooterColumn {
  title: string;
  links: FooterNavItem[];
}

export const FOOTER_COLUMNS: FooterColumn[] = [
  {
    title: 'About SORYNTH',
    links: [
      { label: 'Who We Are', to: '/#about' },
      { label: 'Our Mission', to: '/#about' },
      { label: 'How It Works', to: '/#features' },
    ],
  },
  {
    title: 'What We Do',
    links: [
      { label: 'Emergency Response', to: '/#features' },
      { label: 'SOS Network', to: '/#features' },
      { label: 'LoRa Communication', to: '/#about' },
    ],
  },
  {
    title: 'Reports',
    links: [
      { label: 'Activity Reports', to: '/#portals', note: 'Staff Portal' },
      { label: 'Emergency Reports', to: '/#portals', note: 'Staff Portal' },
      { label: 'Annual Reports', to: '/#portals', note: 'Staff Portal' },
    ],
  },
  {
    title: 'Support',
    links: [
      { label: 'Contact Us', to: '/privacy-policy#contact' },
      { label: 'Help & Support', to: '/#download' },
    ],
  },
  {
    title: 'Legal',
    links: [
      { label: 'Privacy Policy', to: '/privacy-policy' },
      { label: 'Terms & Conditions', to: '/privacy-policy#terms' },
      { label: 'Cookie Policy', to: '/privacy-policy#cookies' },
      { label: 'Accessibility Statement', to: '/privacy-policy#accessibility' },
    ],
  },
];

// Only render social links when real destinations are configured via environment variables
const SOCIAL_LINKS = [
  { label: 'GitHub', url: (import.meta.env.VITE_SOCIAL_GITHUB_URL || '').trim() },
  { label: 'Website', url: (import.meta.env.VITE_SOCIAL_WEBSITE_URL || '').trim() },
].filter((item) => item.url.length > 0);

export const SiteFooter: React.FC = () => {
  return (
    <footer className="border-t border-white/10 bg-gradient-to-b from-[#0B1426] to-[#070E1B] text-white">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 sm:py-16">
        {/* Main Brand + 5 Navigation Columns */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-10 lg:gap-6">
          <div className="sm:col-span-2 lg:col-span-2 space-y-5">
            <Link to="/" className="inline-flex items-center gap-3 group">
              <SorynthLogo variant="symbol" size="sm" showWordmark showTagline />
            </Link>
            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed max-w-xs">
              Hybrid Internet &amp; LoRa emergency SOS communication and department-isolated
              dispatch platform built for resilient crisis response.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={openPrivacyPreferencesModal}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-[#22D3EE]/30 bg-[#101D33] hover:border-[#FF5500]/60 hover:bg-[#152544] text-xs font-semibold text-white transition-all motion-reduce:transition-none"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#FF5500]" />
                <span>Privacy Preferences</span>
              </button>
              <Link
                to="/privacy-policy"
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-white/10 bg-white/[0.03] hover:border-white/25 text-xs font-medium text-slate-300 hover:text-white transition-all motion-reduce:transition-none"
              >
                <ShieldCheck className="w-3.5 h-3.5 text-[#22D3EE]" />
                <span>Privacy Policy</span>
              </Link>
            </div>
          </div>

          {FOOTER_COLUMNS.map((col) => (
            <div key={col.title} className="space-y-3.5">
              <h3 className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#FF5500]">
                {col.title}
              </h3>
              <ul className="space-y-2.5">
                {col.links.map((item) => (
                  <li key={item.label}>
                    <Link
                      to={item.to}
                      className="group inline-flex items-center gap-1.5 text-xs sm:text-sm text-slate-300 hover:text-white transition-colors motion-reduce:transition-none"
                    >
                      <span>{item.label}</span>
                      {item.note && (
                        <span className="whitespace-nowrap text-[10px] px-1.5 py-0.5 rounded bg-[#101D33] border border-white/10 text-slate-400 group-hover:text-[#22D3EE] transition-colors">
                          {item.note}
                        </span>
                      )}
                      <ArrowUpRight className="w-3 h-3 opacity-0 -translate-y-0.5 group-hover:opacity-100 group-hover:translate-y-0 text-[#FF5500] transition-all motion-reduce:transition-none" />
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        {/* Bottom Legal & Identity Bar */}
        <div className="mt-12 pt-8 border-t border-white/10 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="text-xs font-bold tracking-[0.14em] text-white">
              SORYNTH – SIGNAL BEYOND BOUNDARIES
            </div>
            <p className="text-[11px] text-slate-400">
              &copy; {new Date().getFullYear()} SORYNTH. Emergency SOS Mesh Communication System.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-300">
            <Link
              to="/privacy-policy"
              className="hover:text-white transition-colors motion-reduce:transition-none"
            >
              Privacy Policy
            </Link>
            <Link
              to="/privacy-policy#terms"
              className="hover:text-white transition-colors motion-reduce:transition-none"
            >
              Terms &amp; Conditions
            </Link>
            <button
              type="button"
              onClick={openPrivacyPreferencesModal}
              className="text-[#22D3EE] hover:text-[#67E8F9] font-semibold transition-colors motion-reduce:transition-none"
            >
              Privacy Preferences
            </button>
          </div>

          {SOCIAL_LINKS.length > 0 && (
            <div className="flex items-center gap-2.5" aria-label="Configured social links">
              {SOCIAL_LINKS.map((social) => (
                <a
                  key={social.label}
                  href={social.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/15 bg-[#101D33] hover:border-[#FF5500]/60 text-xs font-medium text-slate-200 hover:text-white transition-colors motion-reduce:transition-none"
                >
                  <span>{social.label}</span>
                  <ExternalLink className="w-3 h-3 text-[#22D3EE]" />
                </a>
              ))}
            </div>
          )}
        </div>
      </div>
    </footer>
  );
};
