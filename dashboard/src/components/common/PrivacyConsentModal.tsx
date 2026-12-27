import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ShieldCheck,
  SlidersHorizontal,
  X,
  Check,
  Lock,
  Sparkles,
  Activity,
  ExternalLink,
} from 'lucide-react';
import { SorynthLogo } from './SorynthLogo';

export const PRIVACY_CONSENT_STORAGE_KEY = 'sorynth_privacy_consent_v1';
export const OPEN_PRIVACY_PREFERENCES_EVENT = 'sorynth:open-privacy-preferences';

export interface PrivacyConsentPreferences {
  essential: true;
  uiPreferences: boolean;
  diagnostics: boolean;
  updatedAt: string;
}

export function loadSavedConsent(): PrivacyConsentPreferences | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(PRIVACY_CONSENT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PrivacyConsentPreferences>;
    if (typeof parsed.uiPreferences !== 'boolean' || typeof parsed.diagnostics !== 'boolean') {
      return null;
    }
    return {
      essential: true,
      uiPreferences: parsed.uiPreferences,
      diagnostics: parsed.diagnostics,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
    };
  } catch {
    return null;
  }
}

export function saveConsentPreferences(
  prefs: Omit<PrivacyConsentPreferences, 'essential' | 'updatedAt'>
): PrivacyConsentPreferences {
  const record: PrivacyConsentPreferences = {
    essential: true,
    uiPreferences: Boolean(prefs.uiPreferences),
    diagnostics: Boolean(prefs.diagnostics),
    updatedAt: new Date().toISOString(),
  };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(PRIVACY_CONSENT_STORAGE_KEY, JSON.stringify(record));
    } catch {
      // Ignore storage quota errors
    }
  }
  return record;
}

export function openPrivacyPreferencesModal(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(OPEN_PRIVACY_PREFERENCES_EVENT));
  }
}

interface ToggleSwitchProps {
  id: string;
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange?: (next: boolean) => void;
}

const ToggleSwitch: React.FC<ToggleSwitchProps> = ({
  id,
  label,
  checked,
  disabled = false,
  onChange,
}) => (
  <button
    id={id}
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    disabled={disabled}
    onClick={() => !disabled && onChange?.(!checked)}
    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors motion-reduce:transition-none focus:outline-none focus:ring-2 focus:ring-[#22D3EE]/60 ${
      checked
        ? 'bg-[#FF5500] border-[#FF5500]'
        : 'bg-[#0B1426] border-white/25'
    } ${disabled ? 'opacity-70 cursor-not-allowed' : 'cursor-pointer'}`}
  >
    <span
      className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform motion-reduce:transition-none ${
        checked ? 'translate-x-6' : 'translate-x-1'
      }`}
    />
  </button>
);

export const PrivacyConsentModal: React.FC = () => {
  const [savedConsent, setSavedConsent] = useState<PrivacyConsentPreferences | null>(() =>
    loadSavedConsent()
  );
  const [isOpen, setIsOpen] = useState<boolean>(() => loadSavedConsent() === null);
  const [showCustomize, setShowCustomize] = useState<boolean>(false);
  const [uiPreferences, setUiPreferences] = useState<boolean>(
    () => loadSavedConsent()?.uiPreferences ?? false
  );
  const [diagnostics, setDiagnostics] = useState<boolean>(
    () => loadSavedConsent()?.diagnostics ?? false
  );

  useEffect(() => {
    const handleReopen = () => {
      const current = loadSavedConsent();
      setSavedConsent(current);
      setUiPreferences(current?.uiPreferences ?? false);
      setDiagnostics(current?.diagnostics ?? false);
      setShowCustomize(true);
      setIsOpen(true);
    };

    window.addEventListener(OPEN_PRIVACY_PREFERENCES_EVENT, handleReopen);
    return () => {
      window.removeEventListener(OPEN_PRIVACY_PREFERENCES_EVENT, handleReopen);
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && savedConsent !== null) {
        setUiPreferences(savedConsent.uiPreferences);
        setDiagnostics(savedConsent.diagnostics);
        setShowCustomize(false);
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, savedConsent]);

  if (!isOpen) return null;

  const handleAcceptAll = () => {
    const saved = saveConsentPreferences({ uiPreferences: true, diagnostics: true });
    setSavedConsent(saved);
    setUiPreferences(true);
    setDiagnostics(true);
    setShowCustomize(false);
    setIsOpen(false);
  };

  const handleRejectOptional = () => {
    const saved = saveConsentPreferences({ uiPreferences: false, diagnostics: false });
    setSavedConsent(saved);
    setUiPreferences(false);
    setDiagnostics(false);
    setShowCustomize(false);
    setIsOpen(false);
  };

  const handleOpenCustomize = () => {
    const current = loadSavedConsent();
    setUiPreferences(current?.uiPreferences ?? false);
    setDiagnostics(current?.diagnostics ?? false);
    setShowCustomize(true);
  };

  const handleSaveCustom = () => {
    const saved = saveConsentPreferences({ uiPreferences, diagnostics });
    setSavedConsent(saved);
    setShowCustomize(false);
    setIsOpen(false);
  };

  const handleCancelCustom = () => {
    const current = loadSavedConsent();
    setUiPreferences(current?.uiPreferences ?? false);
    setDiagnostics(current?.diagnostics ?? false);
    if (current !== null) {
      setShowCustomize(false);
      setIsOpen(false);
    } else {
      setShowCustomize(false);
    }
  };

  const formattedSavedDate =
    savedConsent?.updatedAt && !Number.isNaN(Date.parse(savedConsent.updatedAt))
      ? new Date(savedConsent.updatedAt).toLocaleDateString(undefined, {
          year: 'numeric',
          month: 'short',
          day: 'numeric',
        })
      : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="privacy-consent-heading"
      className="fixed inset-x-0 bottom-0 z-50 p-3 sm:p-6 pointer-events-none flex justify-center animate-in fade-in duration-200 motion-reduce:animate-none"
    >
      <div className="pointer-events-auto w-full max-w-3xl rounded-2xl border border-[#22D3EE]/25 bg-gradient-to-br from-[#101D33]/98 via-[#0B1426]/98 to-[#070E1B]/98 backdrop-blur-2xl shadow-[0_24px_70px_-15px_rgba(0,0,0,0.9)] p-5 sm:p-7 text-white">
        {/* Top Brand + Header Row */}
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-4">
            <div className="relative shrink-0 mt-0.5">
              <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-[#FF5500]/20 to-[#22D3EE]/15 border border-[#FF5500]/40 text-[#FF5500] flex items-center justify-center">
                <ShieldCheck className="w-6 h-6" />
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2.5">
                <SorynthLogo variant="symbol" size="xs" />
                <span className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#22D3EE]">
                  SORYNTH Privacy Controls
                </span>
                {formattedSavedDate && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-white/5 border border-white/10 text-slate-300">
                    Preference saved {formattedSavedDate}
                  </span>
                )}
              </div>

              <h2
                id="privacy-consent-heading"
                className="text-lg sm:text-xl font-bold tracking-tight text-white"
              >
                Your Privacy Matters
              </h2>

              <p className="text-xs sm:text-sm text-slate-300 leading-relaxed max-w-2xl">
                We use cookies and similar technologies to improve your experience, protect your
                privacy, and enhance SORYNTH services. Essential storage remains active for
                security and authentication, while optional categories stay off unless you choose
                to enable them.
              </p>

              <div className="pt-0.5">
                <Link
                  to="/privacy-policy"
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#22D3EE] hover:text-[#67E8F9] underline underline-offset-4 transition-colors motion-reduce:transition-none"
                >
                  <span>Read Full Privacy Policy</span>
                  <ExternalLink className="w-3 h-3" />
                </Link>
              </div>
            </div>
          </div>

          {savedConsent !== null && (
            <button
              type="button"
              onClick={handleCancelCustom}
              aria-label="Close privacy settings"
              className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors motion-reduce:transition-none"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Granular Preferences Panel */}
        {showCustomize && (
          <div className="mt-5 pt-5 border-t border-white/10 space-y-3">
            <div className="flex items-center justify-between text-[11px] uppercase tracking-wider font-semibold text-slate-400 px-1">
              <span>Storage Category</span>
              <span>Status</span>
            </div>

            {/* 1. Essential Storage & Security */}
            <div className="flex items-start justify-between gap-4 p-4 rounded-xl bg-[#101D33]/90 border border-[#22D3EE]/25">
              <div className="flex items-start gap-3">
                <div className="w-8 h-8 rounded-lg bg-[#22D3EE]/15 text-[#22D3EE] flex items-center justify-center shrink-0 mt-0.5">
                  <Lock className="w-4 h-4" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs sm:text-sm font-bold text-white">
                      Essential Storage &amp; Security
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#22D3EE]/15 text-[#22D3EE] border border-[#22D3EE]/30">
                      Always Enabled
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-300 leading-relaxed">
                    Required for Supabase session security, RBAC access checks, and saving your
                    privacy consent decision. Cannot be disabled.
                  </p>
                </div>
              </div>
              <ToggleSwitch
                id="consent-essential"
                label="Essential Storage & Security (always enabled)"
                checked={true}
                disabled={true}
              />
            </div>

            {/* 2. Interface Preferences */}
            <div className="flex items-start justify-between gap-4 p-4 rounded-xl bg-[#101D33]/70 border border-white/10 hover:border-white/20 transition-colors motion-reduce:transition-none">
              <div className="flex items-start gap-3">
                <div className="w-8 h-8 rounded-lg bg-[#FF5500]/15 text-[#FF5500] flex items-center justify-center shrink-0 mt-0.5">
                  <Sparkles className="w-4 h-4" />
                </div>
                <div>
                  <label
                    htmlFor="consent-ui-preferences"
                    className="text-xs sm:text-sm font-bold text-white cursor-pointer"
                  >
                    Interface Preferences (Optional)
                  </label>
                  <p className="mt-1 text-xs text-slate-300 leading-relaxed">
                    Remembers optional interface settings such as display theme and sound alert
                    preferences. Remains off until enabled.
                  </p>
                </div>
              </div>
              <ToggleSwitch
                id="consent-ui-preferences"
                label="Toggle Interface Preferences"
                checked={uiPreferences}
                onChange={setUiPreferences}
              />
            </div>

            {/* 3. Service Diagnostics */}
            <div className="flex items-start justify-between gap-4 p-4 rounded-xl bg-[#101D33]/70 border border-white/10 hover:border-white/20 transition-colors motion-reduce:transition-none">
              <div className="flex items-start gap-3">
                <div className="w-8 h-8 rounded-lg bg-amber-400/15 text-amber-400 flex items-center justify-center shrink-0 mt-0.5">
                  <Activity className="w-4 h-4" />
                </div>
                <div>
                  <label
                    htmlFor="consent-diagnostics"
                    className="text-xs sm:text-sm font-bold text-white cursor-pointer"
                  >
                    Service Diagnostics (Optional)
                  </label>
                  <p className="mt-1 text-xs text-slate-300 leading-relaxed">
                    Stores your preference for optional client-side service diagnostics. SORYNTH
                    does not use third-party advertising or cross-site tracking cookies.
                  </p>
                </div>
              </div>
              <ToggleSwitch
                id="consent-diagnostics"
                label="Toggle Service Diagnostics"
                checked={diagnostics}
                onChange={setDiagnostics}
              />
            </div>
          </div>
        )}

        {/* Action Buttons */}
        <div className="mt-5 pt-4 border-t border-white/10 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <span className="text-[11px] text-slate-400">
            {showCustomize
              ? 'Adjust optional categories above, then save or cancel.'
              : 'Essential storage only is active until you choose otherwise.'}
          </span>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 shrink-0">
            {!showCustomize ? (
              <>
                <button
                  type="button"
                  onClick={handleRejectOptional}
                  className="whitespace-nowrap px-4 py-2.5 rounded-xl border border-white/20 bg-[#101D33] hover:bg-[#162744] text-white text-xs font-semibold transition-all motion-reduce:transition-none"
                >
                  Reject Optional
                </button>
                <button
                  type="button"
                  onClick={handleOpenCustomize}
                  className="whitespace-nowrap inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl border border-[#22D3EE]/35 bg-[#101D33] hover:bg-[#162744] text-[#22D3EE] text-xs font-semibold transition-all motion-reduce:transition-none"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>Customize Preferences</span>
                </button>
                <button
                  type="button"
                  onClick={handleAcceptAll}
                  className="whitespace-nowrap px-5 py-2.5 rounded-xl bg-[#FF5500] hover:bg-[#E04B00] text-white text-xs font-bold shadow-[0_8px_22px_-6px_rgba(255,85,0,0.65)] transition-all active:scale-95 motion-reduce:transition-none"
                >
                  Accept All
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={handleCancelCustom}
                  className="whitespace-nowrap px-4 py-2.5 rounded-xl border border-white/20 bg-[#101D33] hover:bg-[#162744] text-slate-200 hover:text-white text-xs font-semibold transition-all motion-reduce:transition-none"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleRejectOptional}
                  className="whitespace-nowrap px-4 py-2.5 rounded-xl border border-white/20 bg-[#0B1426] hover:bg-[#101D33] text-white text-xs font-semibold transition-all motion-reduce:transition-none"
                >
                  Reject Optional
                </button>
                <button
                  type="button"
                  onClick={handleSaveCustom}
                  className="whitespace-nowrap inline-flex items-center justify-center gap-1.5 px-5 py-2.5 rounded-xl bg-[#FF5500] hover:bg-[#E04B00] text-white text-xs font-bold shadow-[0_8px_22px_-6px_rgba(255,85,0,0.65)] transition-all active:scale-95 motion-reduce:transition-none"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Save My Preferences</span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
