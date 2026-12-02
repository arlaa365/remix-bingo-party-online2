import { useState, type FormEvent } from 'react';
import { AlertCircle, Eye, EyeOff, Lock, LogIn, Mail } from 'lucide-react';
import { BINGO_LETTERS } from '../types/bingo';

interface LoginScreenProps {
  loading: boolean;
  error: string | null;
  onClearError?: () => void;
  onLogin: (email: string, password: string) => Promise<{ ok: boolean; error?: string }>;
}

const TILE_COLORS = [
  'bg-blue-600 text-white',
  'bg-rose-600 text-white',
  'bg-amber-400 text-slate-950',
  'bg-emerald-600 text-white',
  'bg-violet-600 text-white',
];

export function LoginScreen({
  loading,
  error,
  onClearError,
  onLogin,
}: LoginScreenProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const displayedError = localError ?? error;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (loading) return;

    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setLocalError('กรุณากรอกอีเมล');
      return;
    }
    if (!password) {
      setLocalError('กรุณากรอกรหัสผ่าน');
      return;
    }

    setLocalError(null);
    onClearError?.();
    await onLogin(trimmedEmail, password);
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F6F7FB] text-slate-900">
      <main className="flex-1 flex items-center justify-center px-4 py-10">
        <section
          aria-labelledby="login-screen-title"
          data-testid="login-screen"
          className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-6 sm:p-8 shadow-sm"
        >
          {/* BINGO Emblem */}
          <div className="mb-5 flex items-center justify-center gap-1.5" aria-label="BINGO">
            {BINGO_LETTERS.map((letter, idx) => (
              <span
                key={letter}
                className={`font-display flex h-10 w-10 items-center justify-center rounded-xl text-xl font-extrabold shadow-xs ${TILE_COLORS[idx]}`}
              >
                {letter}
              </span>
            ))}
          </div>

          <div className="text-center mb-6">
            <h1
              id="login-screen-title"
              className="font-display text-2xl font-extrabold tracking-tight text-slate-900"
            >
              เข้าสู่ระบบเกม BINGO
            </h1>
            <p className="mt-1.5 text-sm text-slate-600">
              กรุณาใช้อีเมลและรหัสผ่านของบัญชีที่สร้างไว้ล่วงหน้า เพื่อเข้าสู่หน้าหลักของเกม
            </p>
          </div>

          <form onSubmit={(e) => void handleSubmit(e)} noValidate className="space-y-4">
            <div>
              <label
                htmlFor="login-email"
                className="mb-1.5 block text-sm font-semibold text-slate-800"
              >
                อีเมล
              </label>
              <div className="relative">
                <Mail
                  className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  id="login-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (localError) setLocalError(null);
                    if (error) onClearError?.();
                  }}
                  placeholder="name@example.com"
                  disabled={loading}
                  data-testid="login-email-input"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50/70 pl-10 pr-4 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 disabled:opacity-60"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="login-password"
                className="mb-1.5 block text-sm font-semibold text-slate-800"
              >
                รหัสผ่าน
              </label>
              <div className="relative">
                <Lock
                  className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  id="login-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (localError) setLocalError(null);
                    if (error) onClearError?.();
                  }}
                  placeholder="กรอกรหัสผ่าน"
                  disabled={loading}
                  data-testid="login-password-input"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50/70 pl-10 pr-11 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 disabled:opacity-60"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 transition-colors cursor-pointer"
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            {displayedError && (
              <div
                role="alert"
                aria-live="assertive"
                data-testid="login-error"
                className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs sm:text-sm font-medium text-rose-700"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{displayedError}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              data-testid="login-submit-button"
              className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm sm:text-base font-bold text-white shadow-sm hover:bg-blue-700 transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
            >
              <LogIn className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" />
              <span>{loading ? 'กำลังเข้าสู่ระบบ...' : 'เข้าสู่ระบบ'}</span>
            </button>
          </form>
        </section>
      </main>

      <footer className="border-t border-slate-200/80 bg-white/60 py-4 text-center text-xs text-slate-500">
        BINGO Party Online
      </footer>
    </div>
  );
}
