import React, { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../api';
import { Field } from '../ui';

function AuthCard({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-full items-center justify-center px-4 py-10">
      <div className="w-full max-w-[400px]">
        <div className="mb-6 text-center">
          <div className="text-xl font-semibold tracking-tight">FreelanceFlow</div>
          <h1 className="mt-4 text-lg font-semibold">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-slate-500">{subtitle}</p>}
        </div>
        <div className="card p-5">{children}</div>
      </div>
    </div>
  );
}

function useAuthSubmit() {
  const qc = useQueryClient();
  const nav = useNavigate();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<any>, to = '/dashboard') => {
    setError(''); setBusy(true);
    try {
      await fn();
      await qc.invalidateQueries({ queryKey: ['me'] });
      nav(to, { replace: true });
    } catch (e: any) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong');
    } finally { setBusy(false); }
  };
  return { error, busy, run, setError };
}

export function LoginPage() {
  const { error, busy, run } = useAuthSubmit();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  return (
    <AuthCard title="Sign in" subtitle="Welcome back.">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); run(() => api('/auth/login', { method: 'POST', body: { email, password } })); }}>
        <Field label="Email"><input className="input" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="Password"><input className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
        <button className="btn-primary w-full" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
      <div className="mt-4 flex items-center justify-between text-sm">
        <Link className="text-slate-500 hover:text-slate-700" to="/forgot-password">Forgot password?</Link>
        <Link className="font-medium text-blue-700" to="/register">Create account</Link>
      </div>
    </AuthCard>
  );
}

export function RegisterPage() {
  const { error, busy, run } = useAuthSubmit();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [timezone, setTimezone] = useState(Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
  return (
    <AuthCard title="Create your account" subtitle="A deadline-first workspace for one freelancer.">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); run(() => api('/auth/register', { method: 'POST', body: { email, password, displayName, timezone } })); }}>
        <Field label="Display name"><input className="input" required value={displayName} onChange={(e) => setDisplayName(e.target.value)} /></Field>
        <Field label="Email"><input className="input" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="Password"><input className="input" type="password" autoComplete="new-password" minLength={8} required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
        <Field label="Timezone"><input className="input" value={timezone} onChange={(e) => setTimezone(e.target.value)} /></Field>
        {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
        <button className="btn-primary w-full" disabled={busy}>{busy ? 'Creating…' : 'Create account'}</button>
      </form>
      <p className="mt-4 text-center text-sm text-slate-500">Already have an account? <Link className="font-medium text-blue-700" to="/login">Sign in</Link></p>
    </AuthCard>
  );
}

export function ForgotPage() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <AuthCard title="Reset your password" subtitle="We'll email you a reset link if the address exists.">
      {sent ? (
        <p className="text-sm text-slate-600">If that email exists, a reset link has been sent.</p>
      ) : (
        <form className="space-y-4" onSubmit={async (e) => {
          e.preventDefault(); setBusy(true);
          try { await api('/auth/password/forgot', { method: 'POST', body: { email } }); } finally { setBusy(false); setSent(true); }
        }}>
          <Field label="Email"><input className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
          <button className="btn-primary w-full" disabled={busy}>{busy ? 'Sending…' : 'Send reset link'}</button>
        </form>
      )}
      <p className="mt-4 text-center text-sm"><Link className="text-slate-500" to="/login">Back to sign in</Link></p>
    </AuthCard>
  );
}

export function ResetPage() {
  const [params] = useSearchParams();
  const [token, setToken] = useState(params.get('token') ?? '');
  const [newPassword, setNewPassword] = useState('');
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <AuthCard title="Choose a new password">
      {done ? (
        <p className="text-sm text-slate-600">Password updated. <Link className="font-medium text-blue-700" to="/login">Sign in</Link></p>
      ) : (
        <form className="space-y-4" onSubmit={async (e) => {
          e.preventDefault(); setError(''); setBusy(true);
          try { await api('/auth/password/reset', { method: 'POST', body: { token, newPassword } }); setDone(true); }
          catch (err: any) { setError(err.message); } finally { setBusy(false); }
        }}>
          <Field label="Reset token"><input className="input" required value={token} onChange={(e) => setToken(e.target.value)} /></Field>
          <Field label="New password"><input className="input" type="password" minLength={8} required value={newPassword} onChange={(e) => setNewPassword(e.target.value)} /></Field>
          {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
          <button className="btn-primary w-full" disabled={busy}>{busy ? 'Saving…' : 'Set password'}</button>
        </form>
      )}
    </AuthCard>
  );
}
