import React from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, Dashboard } from '../api';
import { DueChip, ErrorState, Spinner, StatusBadge } from '../ui';
import { useSession } from '../App';

function StatTile({ label, value, tone }: { label: string; value: number; tone?: string }) {
  return (
    <div className="card p-4">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`mt-1 text-2xl font-semibold ${tone ?? 'text-slate-900'}`}>{value}</div>
    </div>
  );
}

export default function DashboardPage() {
  const { user } = useSession();
  const q = useQuery({ queryKey: ['dashboard'], queryFn: () => api<Dashboard>('/dashboard/summary') });

  if (q.isLoading) return <div className="flex justify-center py-20"><Spinner /></div>;
  if (q.isError) return <ErrorState message="Could not load your dashboard." onRetry={() => q.refetch()} />;
  const d = q.data!;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold">Hi, {user.display_name.split(' ')[0]}</h1>
        <p className="mt-1 text-sm text-slate-500">{new Date(d.asOf + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })} · {d.timezone}</p>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatTile label="Overdue tasks" value={d.overdueTasks} tone={d.overdueTasks ? 'text-red-600' : undefined} />
        <StatTile label="Due today" value={d.tasksDueToday} tone={d.tasksDueToday ? 'text-amber-600' : undefined} />
        <StatTile label="Due this week" value={d.tasksDueThisWeek} />
        <StatTile label="Open tasks" value={d.openTasks} />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <section className="card lg:col-span-2">
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <h2 className="text-sm font-semibold">Upcoming</h2>
            <Link to="/tasks" className="text-xs font-medium text-blue-700">All tasks</Link>
          </div>
          {d.upcoming.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-slate-500">Nothing due. Add a task to get started.</p>
          ) : (
            <ul className="divide-y divide-line">
              {d.upcoming.map((u) => (
                <li key={u.type + u.id}>
                  <Link to={u.type === 'task' ? `/tasks/${u.id}` : `/projects/${u.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-slate-50">
                    <span className="text-xs uppercase tracking-wide text-slate-400">{u.type}</span>
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">{u.title}</span>
                    <StatusBadge status={u.status} />
                    <DueChip due={u.due_date} asOf={d.asOf} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card">
          <div className="border-b border-line px-4 py-3"><h2 className="text-sm font-semibold">Projects</h2></div>
          <div className="space-y-3 p-4 text-sm">
            <div className="flex justify-between"><span className="text-slate-500">Active</span><span className="font-medium">{d.activeProjects}</span></div>
            <div className="flex justify-between"><span className="text-slate-500">Due this week</span><span className="font-medium">{d.projectsDueThisWeek}</span></div>
            <div className="flex justify-between"><span className="text-slate-500">Overdue</span><span className={`font-medium ${d.overdueProjects ? 'text-red-600' : ''}`}>{d.overdueProjects}</span></div>
            <div className="flex justify-between"><span className="text-slate-500">Completed this month</span><span className="font-medium">{d.completedThisMonth}</span></div>
            <Link to="/projects" className="btn-outline mt-2 w-full">View projects</Link>
          </div>
        </section>
      </div>
    </div>
  );
}
