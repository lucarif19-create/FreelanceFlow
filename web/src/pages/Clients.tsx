import React, { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, Client, Project } from '../api';
import { EmptyState, ErrorState, Field, Modal, Spinner, StatusBadge } from '../ui';

export default function ClientsPage() {
  const qc = useQueryClient();
  const [status, setStatus] = useState<'active' | 'archived'>('active');
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [company, setCompany] = useState('');
  const [email, setEmail] = useState('');
  const [err, setErr] = useState('');

  const q = useQuery({
    queryKey: ['clients', status, search],
    queryFn: () => api<{ data: Client[] }>(`/clients?status=${status}&q=${encodeURIComponent(search)}`),
  });

  const create = useMutation({
    mutationFn: () => api<Client>('/clients', { method: 'POST', body: { name, company: company || null, email: email || null }, idem: crypto.randomUUID() }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['clients'] }); setOpen(false); setName(''); setCompany(''); setEmail(''); setErr(''); },
    onError: (e: any) => setErr(e.message),
  });

  const toggle = useMutation({
    mutationFn: (c: Client) => api(`/clients/${c.id}/${c.status === 'active' ? 'archive' : 'restore'}`, { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['clients'] }),
  });

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">Clients</h1>
        <button className="btn-primary" onClick={() => setOpen(true)}>New client</button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-lg border border-line bg-white p-0.5">
          {(['active', 'archived'] as const).map((s) => (
            <button key={s} onClick={() => setStatus(s)}
              className={`rounded-md px-3 py-1.5 text-sm capitalize ${status === s ? 'bg-slate-900 text-white' : 'text-slate-600'}`}>{s}</button>
          ))}
        </div>
        <input className="input max-w-xs" placeholder="Search clients…" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>

      {q.isLoading ? <div className="flex justify-center py-16"><Spinner /></div>
        : q.isError ? <ErrorState message="Could not load clients." onRetry={() => q.refetch()} />
        : q.data!.data.length === 0 ? <EmptyState title="No clients yet" hint="Add your first client to start tracking projects." action={<button className="btn-primary" onClick={() => setOpen(true)}>New client</button>} />
        : (
          <div className="card divide-y divide-line">
            {q.data!.data.map((c) => (
              <div key={c.id} className="flex items-center gap-3 px-4 py-3">
                <Link to={`/clients/${c.id}`} className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{c.name}</div>
                  <div className="truncate text-xs text-slate-500">{[c.company, c.email].filter(Boolean).join(' · ') || 'No contact details'}</div>
                </Link>
                <span className="hidden text-xs text-slate-500 sm:block">{c.active_project_count ?? 0} projects</span>
                <StatusBadge status={c.status} />
                <button className="btn-ghost text-xs" onClick={() => toggle.mutate(c)}>{c.status === 'active' ? 'Archive' : 'Restore'}</button>
              </div>
            ))}
          </div>
        )}

      <Modal open={open} onClose={() => setOpen(false)} title="New client">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
          <Field label="Name"><input className="input" required value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="Company"><input className="input" value={company} onChange={(e) => setCompany(e.target.value)} /></Field>
          <Field label="Email"><input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
          {err && <p className="text-sm text-red-600" role="alert">{err}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-outline" onClick={() => setOpen(false)}>Cancel</button>
            <button className="btn-primary" disabled={create.isPending}>{create.isPending ? 'Saving…' : 'Create client'}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function ClientDetailPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['client', id], queryFn: () => api<Client>(`/clients/${id}`) });
  const projects = useQuery({ queryKey: ['projects', 'client', id], queryFn: () => api<{ data: Project[] }>(`/projects?clientId=${id}`) });
  const del = useMutation({
    mutationFn: () => api(`/clients/${id}`, { method: 'DELETE' }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['clients'] }); nav('/clients'); },
  });

  if (q.isLoading) return <div className="flex justify-center py-16"><Spinner /></div>;
  if (q.isError) return <ErrorState message="Client not found." />;
  const c = q.data!;
  const hasProjects = (projects.data?.data.length ?? 0) > 0;

  return (
    <div className="space-y-5">
      <Link to="/clients" className="text-sm text-slate-500">← Clients</Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{c.name}</h1>
          <p className="mt-1 text-sm text-slate-500">{[c.company, c.email, c.phone].filter(Boolean).join(' · ') || 'No contact details'}</p>
        </div>
        <div className="flex gap-2">
          <StatusBadge status={c.status} />
          <button className="btn-outline text-red-600" disabled={hasProjects || del.isPending}
            title={hasProjects ? 'This client has projects' : undefined} onClick={() => del.mutate()}>Delete</button>
        </div>
      </div>
      {hasProjects && <p className="text-xs text-slate-500">Delete is disabled while this client has projects. Archive it instead.</p>}
      {c.notes && <div className="card p-4 text-sm text-slate-600">{c.notes}</div>}

      <section className="card">
        <div className="border-b border-line px-4 py-3 text-sm font-semibold">Projects</div>
        {projects.isLoading ? <div className="p-6"><Spinner /></div>
          : (projects.data?.data.length ?? 0) === 0 ? <p className="px-4 py-6 text-sm text-slate-500">No projects for this client yet.</p>
          : <ul className="divide-y divide-line">
              {projects.data!.data.map((p) => (
                <li key={p.id}><Link to={`/projects/${p.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-slate-50">
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">{p.name}</span>
                  <StatusBadge status={p.status} />
                </Link></li>
              ))}
            </ul>}
      </section>
    </div>
  );
}
