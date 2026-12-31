import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../api';
import { Field } from '../ui';
import { useSession } from '../App';

export default function SettingsPage() {
  const { user, refresh } = useSession();
  const qc = useQueryClient();
  const nav = useNavigate();
  const [displayName, setDisplayName] = useState(user.display_name);
  const [timezone, setTimezone] = useState(user.timezone);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [confirmText, setConfirmText] = useState('');

  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setMsg(''); setErr('');
    try { await api('/auth/me', { method: 'PATCH', body: { displayName, timezone } }); refresh(); setMsg('Saved.'); }
    catch (e: any) { setErr(e.message); }
  };

  const logout = async () => { await api('/auth/logout', { method: 'POST' }); qc.clear(); nav('/login'); };

  const deleteAccount = async () => {
    if (confirmText !== 'DELETE') return;
    await api('/auth/me', { method: 'DELETE' });
    qc.clear(); nav('/login');
  };

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <h1 className="text-xl font-semibold">Settings</h1>

      <form className="card space-y-4 p-5" onSubmit={save}>
        <h2 className="text-sm font-semibold">Profile</h2>
        <Field label="Display name"><input className="input" value={displayName} onChange={(e) => setDisplayName(e.target.value)} /></Field>
        <Field label="Timezone"><input className="input" value={timezone} onChange={(e) => setTimezone(e.target.value)} /></Field>
        <Field label="Email"><input className="input bg-slate-50" value={user.email} disabled /></Field>
        {msg && <p className="text-sm text-emerald-600">{msg}</p>}
        {err && <p className="text-sm text-red-600" role="alert">{err}</p>}
        <button className="btn-primary">Save changes</button>
      </form>

      <div className="card space-y-3 p-5">
        <h2 className="text-sm font-semibold">Session</h2>
        <button className="btn-outline" onClick={logout}>Sign out</button>
      </div>

      <div className="card space-y-3 border-red-200 p-5">
        <h2 className="text-sm font-semibold text-red-700">Delete account</h2>
        <p className="text-sm text-slate-600">This deletes your account and all clients, projects and tasks. Type DELETE to confirm.</p>
        <input className="input" placeholder="DELETE" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} />
        <button className="btn-outline text-red-600" disabled={confirmText !== 'DELETE'} onClick={deleteAccount}>Delete my account</button>
      </div>
    </div>
  );
}
