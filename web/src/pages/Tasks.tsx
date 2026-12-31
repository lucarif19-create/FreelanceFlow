import React, { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, Task } from '../api';
import { DueChip, EmptyState, ErrorState, Field, PriorityBadge, Spinner, StatusBadge } from '../ui';

export default function TasksPage() {
  const [status, setStatus] = useState('');
  const [overdue, setOverdue] = useState(false);
  const q = useQuery({
    queryKey: ['tasks', 'all', status, overdue],
    queryFn: () => api<{ data: Task[]; asOf: string }>(`/tasks?limit=200${status ? `&status=${status}` : ''}${overdue ? '&overdue=true' : ''}`),
  });

  if (q.isLoading) return <div className="flex justify-center py-16"><Spinner /></div>;
  if (q.isError) return <ErrorState message="Could not load tasks." onRetry={() => q.refetch()} />;
  const asOf = q.data!.asOf;
  const tasks = q.data!.data;

  const buckets: { label: string; items: Task[] }[] = [
    { label: 'Overdue', items: tasks.filter((t) => t.status !== 'done' && t.due_date && t.due_date < asOf) },
    { label: 'Today', items: tasks.filter((t) => t.status !== 'done' && t.due_date === asOf) },
    { label: 'This week', items: tasks.filter((t) => t.status !== 'done' && t.due_date && t.due_date > asOf && t.due_date <= addDays(asOf, 7)) },
    { label: 'Later', items: tasks.filter((t) => t.status !== 'done' && t.due_date && t.due_date > addDays(asOf, 7)) },
    { label: 'No date', items: tasks.filter((t) => t.status !== 'done' && !t.due_date) },
    { label: 'Done', items: tasks.filter((t) => t.status === 'done') },
  ].filter((b) => b.items.length > 0);

  return (
    <div className="space-y-5">
      <h1 className="text-xl font-semibold">All tasks</h1>
      <div className="flex flex-wrap items-center gap-2">
        <select className="input max-w-[160px]" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          {['todo', 'in_progress', 'blocked', 'done'].map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}
        </select>
        <label className="flex items-center gap-2 text-sm text-slate-600">
          <input type="checkbox" checked={overdue} onChange={(e) => setOverdue(e.target.checked)} /> Overdue only
        </label>
      </div>

      {tasks.length === 0 ? <EmptyState title="No tasks" hint="Add tasks from a project page." />
        : buckets.map((b) => (
          <section key={b.label} className="card">
            <div className="border-b border-line px-4 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-500">{b.label} · {b.items.length}</div>
            <ul className="divide-y divide-line">
              {b.items.map((t) => (
                <li key={t.id}>
                  <Link to={`/tasks/${t.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-slate-50">
                    <div className="min-w-0 flex-1">
                      <div className={`truncate text-sm ${t.status === 'done' ? 'text-slate-400 line-through' : 'font-medium'}`}>{t.title}</div>
                      <div className="truncate text-xs text-slate-500">{t.project_name}</div>
                    </div>
                    <PriorityBadge priority={t.priority} />
                    <StatusBadge status={t.status} />
                    <DueChip due={t.due_date} asOf={asOf} />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
    </div>
  );
}

function addDays(date: string, n: number) {
  return new Date(new Date(date + 'T00:00:00Z').getTime() + n * 86400000).toISOString().slice(0, 10);
}

export function TaskDetailPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [err, setErr] = useState('');
  const q = useQuery({ queryKey: ['task', id], queryFn: () => api<Task>(`/tasks/${id}`) });

  const patch = useMutation({
    mutationFn: (body: any) => api<Task>(`/tasks/${id}`, { method: 'PATCH', body, ifMatch: q.data!.version }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['task', id] }); qc.invalidateQueries({ queryKey: ['tasks'] }); },
    onError: (e: any) => setErr(e.message),
  });
  const setStatus = useMutation({
    mutationFn: (status: string) => api<Task>(`/tasks/${id}/status`, { method: 'POST', body: { status }, ifMatch: q.data!.version }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['task', id] }); qc.invalidateQueries({ queryKey: ['tasks'] }); },
    onError: (e: any) => setErr(e.message),
  });
  const del = useMutation({
    mutationFn: () => api(`/tasks/${id}`, { method: 'DELETE' }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['tasks'] }); nav(-1); },
  });

  if (q.isLoading) return <div className="flex justify-center py-16"><Spinner /></div>;
  if (q.isError) return <ErrorState message="Task not found." />;
  const t = q.data!;

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <button onClick={() => nav(-1)} className="text-sm text-slate-500">← Back</button>
      <div className="card space-y-4 p-5">
        <Field label="Title">
          <input className="input text-base font-medium" defaultValue={t.title} onBlur={(e) => { if (e.target.value !== t.title) patch.mutate({ title: e.target.value }); }} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Status">
            <select className="input" value={t.status} onChange={(e) => setStatus.mutate(e.target.value)}>
              {['todo', 'in_progress', 'blocked', 'done'].map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}
            </select>
          </Field>
          <Field label="Priority">
            <select className="input" value={t.priority} onChange={(e) => patch.mutate({ priority: e.target.value })}>
              {['low', 'medium', 'high'].map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </Field>
          <Field label="Due date">
            <input className="input" type="date" value={t.due_date ?? ''} onChange={(e) => patch.mutate({ dueDate: e.target.value || null })} />
          </Field>
          <Field label="Project">
            <Link to={`/projects/${t.project_id}`} className="input block text-blue-700">{t.project_name}</Link>
          </Field>
        </div>
        <Field label="Description">
          <textarea className="input min-h-[100px]" defaultValue={t.description ?? ''} onBlur={(e) => { if (e.target.value !== (t.description ?? '')) patch.mutate({ description: e.target.value }); }} />
        </Field>
        {err && <p className="text-sm text-red-600" role="alert">{err}</p>}
        <div className="flex items-center justify-between border-t border-line pt-4">
          <span className="text-xs text-slate-400">Updated {new Date(t.updated_at).toLocaleString()}</span>
          <button className="btn-outline text-red-600" onClick={() => { if (confirm('Delete this task?')) del.mutate(); }}>Delete task</button>
        </div>
      </div>
    </div>
  );
}
