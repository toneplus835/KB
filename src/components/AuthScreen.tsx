import React, { useState } from 'react';
import { Scale, ArrowRight, ShieldCheck } from 'lucide-react';
import { apiFetch, setInMemoryToken } from '../lib/api';
import type { RuntimeConfig, UserProfile } from '../../shared/types';

interface AuthScreenProps {
  config: RuntimeConfig | null;
  onAuthenticated: (user: UserProfile) => void;
}

type AuthMode = 'login' | 'register' | 'reset';

export const AuthScreen: React.FC<AuthScreenProps> = ({ config, onAuthenticated }) => {
  const [mode, setMode] = useState<AuthMode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [role, setRole] = useState<'lawyer' | 'student' | 'researcher'>('lawyer');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [imgFailed, setImgFailed] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setBusy(true);
    const cleanEmail = email.trim().toLowerCase();
    const cleanName = fullName.trim();
    try {
      if (mode === 'login') {
        const res = await apiFetch<{ user: UserProfile; token?: string }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email: cleanEmail, password }),
        });
        if (res.token) setInMemoryToken(res.token);
        onAuthenticated(res.user);
      } else if (mode === 'register') {
        if (!cleanName) {
          setError('Please enter your full name.');
          return;
        }
        const res = await apiFetch<{
          user: UserProfile | null;
          token?: string;
          requiresEmailConfirmation: boolean;
          message: string;
        }>('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({ email: cleanEmail, password, fullName: cleanName, role }),
        });
        if (res.token) setInMemoryToken(res.token);
        if (res.requiresEmailConfirmation || !res.user) {
          setNotice(res.message);
          setMode('login');
        } else {
          onAuthenticated(res.user);
        }
      } else {
        const res = await apiFetch<{ message: string }>('/api/auth/reset', {
          method: 'POST',
          body: JSON.stringify({ email: cleanEmail }),
        });
        setNotice(res.message);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete request.');
    } finally {
      setBusy(false);
    }
  };

  const handleSampleAccess = async () => {
    setError('');
    setBusy(true);
    try {
      const res = await apiFetch<{ user: UserProfile; token?: string }>('/api/auth/demo', {
        method: 'POST',
      });
      if (res.token) setInMemoryToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open sample workspace.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen w-full bg-[#F8F9F7] grid lg:grid-cols-[1.08fr_0.92fr] items-stretch">
      {/* Left Scholarly Editorial Pane */}
      <div className="relative hidden lg:flex flex-col justify-between overflow-hidden bg-[#13261C] text-white">
        {!imgFailed ? (
          <img
            src="/src/assets/images/auth_legal_chambers_1798292361083.jpg"
            alt="Contemporary Indian legal chambers with law reporters and brass desk lamp"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="absolute inset-0 h-full w-full object-cover object-center opacity-70"
          />
        ) : (
          <div className="absolute inset-0 bg-gradient-to-br from-[#0E231A] via-[#1B4332] to-[#13261C]" />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-[#0E231A]/95 via-[#0E231A]/55 to-[#0E231A]/40" />

        <div className="relative z-10 flex items-center gap-2.5 p-10">
          <Scale className="h-5 w-5 text-[#C9AE6C]" />
          <span className="font-serif text-[20px] font-semibold tracking-tight">Caseleaf AI</span>
        </div>

        <div className="relative z-10 max-w-xl p-10 pb-12">
          <p className="mb-3 text-[12px] tracking-wide text-[#D8C28B]">
            Indian legal research · Verified evidence workspace
          </p>
          <h1 className="font-serif text-[38px] leading-[1.12] font-semibold text-white">
            Every finding grounded in the page you can inspect.
          </h1>
          <p className="mt-4 text-[15px] leading-relaxed text-[#DDE5DF]">
            Private case workspaces for advocates, chambers, and law students. Compare agreements,
            review noisy scans, track contradictory records, and export cited PDF or DOCX memos
            without invented law.
          </p>
          <div className="mt-8 pt-6 border-t border-white/15 flex flex-wrap items-center gap-x-5 gap-y-2 text-[12.5px] text-[#CBD6CE]">
            <span>English, Hindi &amp; Hinglish</span>
            <span aria-hidden="true">·</span>
            <span>Exact quote verification</span>
            <span aria-hidden="true">·</span>
            <span>PDF.js page highlighting</span>
          </div>
        </div>
      </div>

      {/* Right Authentication Form */}
      <div className="flex flex-col justify-center px-6 py-10 sm:px-12 lg:px-16 bg-[#FFFFFF]">
        <div className="mx-auto w-full max-w-[400px]">
          <div className="mb-8 flex items-center gap-2 lg:hidden">
            <Scale className="h-5 w-5 text-[#1B4332]" />
            <span className="font-serif text-[20px] font-semibold text-[#13261C]">Caseleaf AI</span>
          </div>

          <h2 className="font-serif text-[28px] font-semibold tracking-tight text-[#13261C]">
            {mode === 'login'
              ? 'Sign in to your chambers'
              : mode === 'register'
                ? 'Create a private account'
                : 'Reset your password'}
          </h2>
          <p className="mt-1.5 text-[14px] text-[#4A5951]">
            {config?.mode === 'supabase'
              ? 'Connected to Supabase Auth with strict per-case row security.'
              : 'Running in Local Preview Mode until Supabase environment variables are added.'}
          </p>

          <div className="mt-6 flex items-center gap-1 rounded-lg bg-[#F2F4F1] p-1">
            {(['login', 'register', 'reset'] as AuthMode[]).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => {
                  setMode(tab);
                  setError('');
                  setNotice('');
                }}
                className={`flex-1 rounded-md px-3 py-2 text-[13px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  mode === tab
                    ? 'bg-white text-[#13261C] shadow-xs'
                    : 'text-[#4A5951] hover:text-[#13261C]'
                }`}
              >
                {tab === 'login' ? 'Sign In' : tab === 'register' ? 'Register' : 'Reset'}
              </button>
            ))}
          </div>

          {error && (
            <div role="alert" className="mt-4 rounded-lg border border-[#E5B8B8] bg-[#FDF5F5] px-3.5 py-2.5 text-[13px] text-[#7A2020]">
              {error}
            </div>
          )}
          {notice && (
            <div role="status" className="mt-4 rounded-lg border border-[#CBD8CE] bg-[#F2F6F3] px-3.5 py-2.5 text-[13px] text-[#1B4332]">
              {notice}
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            {mode === 'register' && (
              <>
                <div>
                  <label htmlFor="auth-name" className="block text-[13px] font-medium text-[#13261C] mb-1.5">
                    Full name
                  </label>
                  <input
                    id="auth-name"
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Adv. Ananya Deshmukh"
                    className="w-full rounded-lg border border-[#CBD3C8] bg-white px-3.5 py-2.5 text-[14px] text-[#13261C] placeholder:text-[#7D8B82] focus:border-[#1B4332] focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="auth-role" className="block text-[13px] font-medium text-[#13261C] mb-1.5">
                    Profile role
                  </label>
                  <select
                    id="auth-role"
                    value={role}
                    onChange={(e) => setRole(e.target.value as 'lawyer' | 'student' | 'researcher')}
                    className="w-full rounded-lg border border-[#CBD3C8] bg-white px-3.5 py-2.5 text-[14px] text-[#13261C] focus:border-[#1B4332] focus:outline-none"
                  >
                    <option value="lawyer">Lawyer / Advocate</option>
                    <option value="student">Law Student</option>
                    <option value="researcher">Legal Researcher</option>
                  </select>
                </div>
              </>
            )}

            <div>
              <label htmlFor="auth-email" className="block text-[13px] font-medium text-[#13261C] mb-1.5">
                Email address
              </label>
              <input
                id="auth-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@chambers.in"
                className="w-full rounded-lg border border-[#CBD3C8] bg-white px-3.5 py-2.5 text-[14px] text-[#13261C] placeholder:text-[#7D8B82] focus:border-[#1B4332] focus:outline-none"
              />
            </div>

            {mode !== 'reset' && (
              <div>
                <label htmlFor="auth-password" className="block text-[13px] font-medium text-[#13261C] mb-1.5">
                  Password
                </label>
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={mode === 'register' ? 8 : 1}
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'register' ? 'At least 8 characters' : 'Enter your password'}
                  className="w-full rounded-lg border border-[#CBD3C8] bg-white px-3.5 py-2.5 text-[14px] text-[#13261C] placeholder:text-[#7D8B82] focus:border-[#1B4332] focus:outline-none"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#1B4332] px-4 py-2.5 text-[14px] font-medium text-white transition-colors hover:bg-[#143527] disabled:opacity-60 cursor-pointer"
            >
              <span>
                {busy
                  ? 'Working...'
                  : mode === 'login'
                    ? 'Sign In'
                    : mode === 'register'
                      ? 'Create Account'
                      : 'Send Reset Link'}
              </span>
              {!busy && <ArrowRight className="h-4 w-4" />}
            </button>
          </form>

          <div className="my-6 flex items-center gap-3 text-[12px] text-[#66756D]">
            <span className="h-px flex-1 bg-[#DFE4DD]" />
            <span>or explore right away</span>
            <span className="h-px flex-1 bg-[#DFE4DD]" />
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={handleSampleAccess}
            className="w-full rounded-lg border border-[#CBD3C8] bg-[#F8F9F7] px-4 py-2.5 text-[13.5px] font-medium text-[#13261C] transition-colors hover:border-[#9C7F3F] hover:bg-[#FBF8F1] disabled:opacity-60 cursor-pointer"
          >
            Open Sample Case (Mehta Agro v. Deccan Cold Chain)
          </button>

          <div className="mt-6 flex items-start gap-2 text-[12px] leading-relaxed text-[#66756D]">
            <ShieldCheck className="h-4 w-4 shrink-0 text-[#1B4332] mt-0.5" />
            <span>
              Case files remain isolated per user and matter. Keys are never requested or entered in the browser.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
