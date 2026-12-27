import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Lock, Mail, ArrowRight, ArrowLeft, AlertCircle, Eye, EyeOff, Sun, Moon } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { SorynthLogo } from '../components/common/SorynthLogo';

const PORTAL_LABELS: Record<string, string> = {
  admin: 'ADMIN Portal',
  department: 'DEPARTMENT Portal',
  operator: 'OPERATOR Portal',
};

export const LoginPage: React.FC = () => {
  const { user, signIn, error: authError } = useAuth();
  const { isDark, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const portalParam = (searchParams.get('portal') || '').toLowerCase();
  const portalLabel = PORTAL_LABELS[portalParam] || null;

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fieldsUnlocked, setFieldsUnlocked] = useState(false);
  const [loading, setLoading] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) {
      setEmail('');
      setPassword('');
      setShowPassword(false);
      setFieldsUnlocked(false);
    }
  }, [user]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);

    if (!email.trim() || !password) {
      setLocalError('Please enter both email address and password.');
      return;
    }

    setLoading(true);

    try {
      const res = await signIn(email.trim(), password);

      if (res.success) {
        setEmail('');
        setPassword('');
        setShowPassword(false);
        if (res.systemRole === 'SUPER_ADMIN') {
          navigate('/admin');
        } else if (res.systemRole === 'DEPARTMENT') {
          navigate('/department');
        } else {
          navigate('/operator');
        }
      } else {
        setLocalError(res.error || 'Authentication failed. Please verify credentials.');
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Authentication failed';
      setLocalError(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-[#0B1426] text-[#f5f5f7] relative overflow-hidden transition-colors duration-200">
      {/* Top Floating Navigation & Theme Switcher */}
      <div className="absolute top-5 left-5 z-20">
        <Link
          to="/"
          className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full border border-cyan-400/20 bg-[#0F1C36]/90 backdrop-blur-xl shadow-ios-pill text-xs font-medium text-slate-200 hover:text-white transition-all active:scale-95"
        >
          <ArrowLeft className="w-3.5 h-3.5 text-[#FF5500]" />
          <span>Official Portal</span>
        </Link>
      </div>
      <div className="absolute top-5 right-5 z-20">
        <button
          onClick={toggleTheme}
          type="button"
          aria-label={isDark ? 'Switch to Light Theme' : 'Switch to Dark Theme'}
          className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full border border-cyan-400/20 bg-[#0F1C36]/90 backdrop-blur-xl shadow-ios-pill text-xs font-medium text-slate-200 hover:text-white transition-all active:scale-95"
        >
          {isDark ? (
            <>
              <Sun className="w-3.5 h-3.5 text-amber-400" />
              <span>Light Mode</span>
            </>
          ) : (
            <>
              <Moon className="w-3.5 h-3.5 text-sky-600" />
              <span>Dark Mode</span>
            </>
          )}
        </button>
      </div>

      {/* Background ambient lighting (Emergency Orange & Cyan tactical glow) */}
      <div className="absolute top-1/4 left-1/2 -translate-x-1/2 w-[620px] h-[360px] bg-[#22D3EE]/10 rounded-full blur-[130px] pointer-events-none" />
      <div className="absolute bottom-1/4 left-1/3 w-[360px] h-[240px] bg-[#FF5500]/12 rounded-full blur-[120px] pointer-events-none" />

      {/* Centered Command Card Surface */}
      <div className="relative w-full max-w-[440px] z-10">
        <div className="p-8 sm:p-9 rounded-[28px] border border-cyan-400/20 bg-[#0F1C36]/95 backdrop-blur-2xl shadow-2xl transition-colors duration-200">

          {/* Brand Header */}
          <div className="flex flex-col items-center text-center mb-7">
            <SorynthLogo variant="symbol" size="md" className="mb-3" />
            <SorynthLogo variant="wordmark" size="lg" className="mb-2.5" />
            <p className="text-xs text-slate-400">
              Rescue Command &amp; Field Operator Portal
            </p>
            {portalLabel && (
              <span className="mt-2.5 inline-flex items-center px-3 py-1 rounded-full border border-[#FF5500]/40 bg-[#FF5500]/10 text-[#FF5500] text-[11px] font-bold uppercase tracking-wider">
                {portalLabel}
              </span>
            )}
          </div>

          {/* Error Banner */}
          {(localError || authError) && (
            <div className="mb-6 p-3.5 rounded-[16px] border border-ios-red/30 bg-ios-red/10 text-xs text-ios-red flex items-start gap-2.5 animate-in fade-in duration-200">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="leading-relaxed">
                {localError || authError}
              </div>
            </div>
          )}

          {/* Sign In Form */}
          <form onSubmit={handleSubmit} autoComplete="off" className="space-y-4">
            <div>
              <label className="block text-[11px] font-semibold text-[#a1a1a6] mb-1.5 uppercase tracking-wider">
                Official Email
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  name="email"
                  required
                  readOnly={!fieldsUnlocked}
                  onFocus={() => setFieldsUnlocked(true)}
                  onPointerDown={() => setFieldsUnlocked(true)}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Enter your official email"
                  autoComplete="off"
                  className="w-full pl-10 pr-3.5 py-3 rounded-[14px] border border-cyan-400/20 bg-[#0b132b]/80 text-white text-xs placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-cyan-400/40 transition-all"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-[#a1a1a6] mb-1.5 uppercase tracking-wider">
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  name="password"
                  required
                  readOnly={!fieldsUnlocked}
                  onFocus={() => setFieldsUnlocked(true)}
                  onPointerDown={() => setFieldsUnlocked(true)}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="PASSWORD"
                  autoComplete="new-password"
                  className="w-full pl-10 pr-10 py-3 rounded-[14px] border border-cyan-400/20 bg-[#0b132b]/80 text-white text-xs placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-cyan-400/40 transition-all"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white transition-colors"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full mt-2 py-3.5 px-4 rounded-[14px] bg-[#FF5500] hover:bg-[#E04B00] active:scale-[0.98] text-white font-bold text-xs shadow-[0_8px_22px_-6px_rgba(255,85,0,0.6)] flex items-center justify-center gap-2 transition-all disabled:opacity-50"
            >
              {loading ? (
                <>
                  <span className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  <span>Verifying Credentials...</span>
                </>
              ) : (
                <>
                  <span>Sign In to Console</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>

          {/* Access Policy Footer Notice */}
          <div className="mt-7 pt-5 border-t border-white/[0.08] text-center">
            <p className="text-[11px] text-ios-secondary leading-relaxed">
              Operator accounts are provisioned exclusively by ADMIN. Unregistered users cannot self-enroll.
            </p>
            <div className="mt-3 flex items-center justify-center gap-2 text-[10px] text-neutral-400 font-mono">
              <span className="w-1.5 h-1.5 rounded-full bg-ios-green" />
              <span>RBAC Policy Active • Supabase Auth</span>
            </div>
          </div>

        </div>
      </div>
    </div>
  );
};
