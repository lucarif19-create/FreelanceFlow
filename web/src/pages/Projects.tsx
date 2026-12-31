import React, { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, Client, Project, Task } from '../api';
import { DueChip, EmptyState, ErrorState, Field, Modal, Spinner, StatusBadge } from '../ui';

const TRANSITIONS: Record<string, string[]> = {
  draft: ['active'],
  active: ['on_hold', 'completed', 'cancelled'],
  on_hold: ['active', 'cancelled'],
  completed: ['active'],
  cancelled: ['draft'],
};

export default function ProjectsPage() {
  const qc = useQueryClient();
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [clientId, setClientId] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [err, setErr] = useState('');

  const q = useQuery({ queryKey: ['projects', status], queryFn: () => api<{ data: Project[]; asOf: string }>(`/projects?sort=due_date&order=asc${status ? `&status=${status}` : ''}`) });
  const clients = useQuery({ queryKey: ['clients', 'all'], queryFn: () => api<{ data: Client[] }>('/clients?limit=100') });

  const create = useMutation({
    mutationFn: () => api<Project>('/projects', { method: 'POST', body: { name, clientId, dueDate: dueDate || null }, idem: crypto.randomUUID() }),
    onSuccess: (p) => { qc.invalidateQueries({ queryKey: ['projects'] }); setOpen(false); setName(''); setDueDate(''); setErr(''); },
    onError: (e: any) => setErr(e.message),
  });

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">Projects</h1>
        <button className="btn-primary" onClick={() => setOpen(true)}>New project</button>
      </div>

      <div className="flex flex-wrap gap-2">
        {['', 'draft', 'active', 'on_hold', 'completed', 'cancelled'].map((s) => (
          <button key={s} onClick={() => setStatus(s)}
            className={`rounded-full border px-3 py-1 text-xs ${status === s ? 'border-slate-900 bg-slate-900 text-white' : 'border-line bg-white text-slate-600'}`}>
            {s === '' ? 'All' : s.replace('_', ' ')}
          </button>
        ))}
      </div>

      {q.isLoading ? <div className="flex justify-center py-16"><Spinner /></div>
        : q.isError ? <ErrorState message="Could not load projects." onRetry={() => q.refetch()} />
        : q.data!.data.length === 0 ? <EmptyState title="No projects yet" hint="Create a project under one of your clients." action={<button className="btn-primary" onClick={() => setOpen(true)}>New project</button>} />
        : (
          <div className="card divide-y divide-line">
            {q.data!.data.map((p) => (
              <Link key={p.id} to={`/projects/${p.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-slate-50">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{p.name}</div>
                  <div className="truncate text-xs text-slate-500">{p.client_name}</div>
                </div>
                <StatusBadge status={p.status} />
                <DueChip due={p.due_date} asOf={q.data!.asOf} />
              </Link>
            ))}
          </div>
        )}

      <Modal open={open} onClose={() => setOpen(false)} title="New project">
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
          <Field label="Name"><input className="input" required value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="Client">
            <select className="input" required value={clientId} onChange={(e) => setClientId(e.target.value)}>
              <option value="">Select a client…</option>
              {(clients.data?.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          <Field label="Due date"><input className="input" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} /></Field>
          {err && <p className="text-sm text-red-600" role="alert">{err}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-outline" onClick={() => setOpen(false)}>Cancel</button>
            <button className="btn-primary" disabled={create.isPending}>{create.isPending ? 'Saving…' : 'Create project'}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function ProjectDetailPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const [newTask, setNewTask] = useState('');
  const [err, setErr] = useState('');
  const [confirmComplete, setConfirmComplete] = useState(false);

  const p = useQuery({ queryKey: ['project', id], queryFn: () => api<Project>(`/projects/${id}`) });
  const tasks = useQuery({ queryKey: ['tasks', 'project', id], queryFn: () => api<{ data: Task[]; asOf: string }>(`/projects/${id}/tasks`) });

  const addTask = useMutation({
    mutationFn: () => api<Task>(`/projects/${id}/tasks`, { method: 'POST', body: { title: newTask }, idem: crypto.randomUUID() }),
    onSuccess: () => { setNewTask(''); qc.invalidateQueries({ queryKey: ['tasks', 'project', id] }); qc.invalidateQueries({ queryKey: ['project', id] }); },
    onError: (e: any) => setErr(e.message),
  });

  const setStatus = useMutation({
    mutationFn: (v: { status: string; force?: boolean }) => api(`/projects/${id}/status`, { method: 'POST', body: v, ifMatch: p.data!.version }),
    onSuccess: () => { setConfirmComplete(false); qc.invalidateQueries({ queryKey: ['project', id] }); qc.invalidateQueries({ queryKey: ['projects'] }); },
    onError: (e: any) => { if (e.code === 'PROJECT_HAS_OPEN_TASKS') setConfirmComplete(true); else setErr(e.message); },
  });

  const taskStatus = useMutation({
    mutationFn: (t: Task) => api(`/tasks/${t.id}/status`, { method: 'POST', body: { status: t.status === 'done' ? 'todo' : 'done' }, ifMatch: t.version }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['tasks', 'project', id] }); qc.invalidateQueries({ queryKey: ['project', id] }); },
  });

  if (p.isLoading) return <div className="flex justify-center py-16"><Spinner /></div>;
  if (p.isError) return <ErrorState message="Project not found." />;
  const proj = p.data!;
  const asOf = tasks.data?.asOf;
  const locked = ['completed', 'cancelled'].includes(proj.status);

  return (
    <div className="space-y-5">
      <Link to="/projects" className="text-sm text-slate-500">← Projects</Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{proj.name}</h1>
          <p className="mt-1 text-sm text-slate-500">{proj.client_name} · due {proj.due_date ?? '—'}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={proj.status} />
          {TRANSITIONS[proj.status]?.map((t) => (
            <button key={t} className="btn-outline text-xs" onClick={() => setStatus.mutate({ status: t })}>
              {t === 'active' && proj.status === 'completed' ? 'Reopen' : t.replace('_', ' ')}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {(['todo', 'in_progress', 'blocked', 'done'] as const).map((s) => (
          <div key={s} className="card p-3">
            <div className="text-xs text-slate-500">{s.replace('_', ' ')}</div>
            <div className="text-lg font-semibold">{proj.taskCounts?.[s] ?? 0}</div>
          </div>
        ))}
      </div>

      <section className="card">
        <div className="border-b border-line px-4 py-3 text-sm font-semibold">Tasks</div>
        {!locked && (
          <form className="flex gap-2 border-b border-line p-3" onSubmit={(e) => { e.preventDefault(); if (newTask.trim()) addTask.mutate(); }}>
            <input className="input" placeholder="Add a task…" value={newTask} onChange={(e) => setNewTask(e.target.value)} />
            <button className="btn-primary" disabled={addTask.isPending}>Add</button>
          </form>
        )}
        {err && <p className="px-4 py-2 text-sm text-red-600">{err}</p>}
        {tasks.isLoading ? <div className="p-6"><Spinner /></div>
          : (tasks.data?.data.length ?? 0) === 0 ? <p className="px-4 py-6 text-sm text-slate-500">No tasks yet.</p>
          : <ul className="divide-y divide-line">
              {tasks.data!.data.map((t) => (
                <li key={t.id} className="flex items-center gap-3 px-4 py-3">
                  <button aria-label="Toggle done" onClick={() => taskStatus.mutate(t)}
                    className={`h-5 w-5 shrink-0 rounded-full border ${t.status === 'done' ? 'border-emerald-500 bg-emerald-500 text-white' : 'border-slate-300'}`}>
                    {t.status === 'done' ? '✓' : ''}
                  </button>
                  <Link to={`/tasks/${t.id}`} className="min-w-0 flex-1">
                    <div className={`truncate text-sm ${t.status === 'done' ? 'text-slate-400 line-through' : 'font-medium'}`}>{t.title}</div>
                  </Link>
                  <StatusBadge status={t.status} />
                  <DueChip due={t.due_date} asOf={asOf} />
                </li>
              ))}
            </ul>}
      </section>

      <Modal open={confirmComplete} onClose={() => setConfirmComplete(false)} title="Complete project with open tasks?">
        <p className="text-sm text-slate-600">This project still has open tasks. Completing it will leave them open.</p>
        <div className="mt-4 flex justify-end gap-2">
          <button className="btn-outline" onClick={() => setConfirmComplete(false)}>Cancel</button>
          <button className="btn-primary" onClick={() => setStatus.mutate({ status: 'completed', force: true })}>Complete anyway</button>
        </div>
      </Modal>
    </div>
  );
}
