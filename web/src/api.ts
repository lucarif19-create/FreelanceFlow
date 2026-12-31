export type User = { id: string; email: string; display_name: string; timezone: string; created_at?: string };
export type Client = {
  id: string; name: string; company: string | null; email: string | null; phone: string | null; notes: string | null;
  status: 'active' | 'archived'; active_project_count?: number; created_at: string; updated_at: string;
};
export type Project = {
  id: string; client_id: string; client_name?: string; name: string; description: string | null;
  status: 'draft' | 'active' | 'on_hold' | 'completed' | 'cancelled';
  start_date: string | null; due_date: string | null; completed_at: string | null; budget_note: string | null;
  version: number; created_at: string; updated_at: string;
  taskCounts?: Record<string, number>; overdueTaskCount?: number; asOf?: string;
};
export type Task = {
  id: string; project_id: string; project_name?: string; title: string; description: string | null;
  status: 'todo' | 'in_progress' | 'blocked' | 'done'; priority: 'low' | 'medium' | 'high';
  due_date: string | null; completed_at: string | null; position: number; version: number;
  created_at: string; updated_at: string;
};
export type Dashboard = {
  asOf: string; timezone: string; activeProjects: number; projectsDueThisWeek: number; overdueProjects: number;
  openTasks: number; tasksDueToday: number; tasksDueThisWeek: number; overdueTasks: number; completedThisMonth: number;
  upcoming: { type: 'project' | 'task'; id: string; title: string; due_date: string; status: string; project_name: string }[];
};

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: any) { super(message); }
}

function csrf(): string {
  const m = document.cookie.match(/(?:^|;\s*)ff_csrf=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : '';
}

export async function api<T>(path: string, opts: { method?: string; body?: any; ifMatch?: number; idem?: string } = {}): Promise<T> {
  const method = opts.method ?? 'GET';
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (method !== 'GET' && method !== 'HEAD') headers['X-CSRF-Token'] = csrf();
  if (opts.ifMatch !== undefined) headers['If-Match'] = `"${opts.ifMatch}"`;
  if (opts.idem) headers['Idempotency-Key'] = opts.idem;
  const res = await fetch(`/api/v1${path}`, {
    method, headers, credentials: 'same-origin',
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const e = data?.error ?? {};
    throw new ApiError(res.status, e.code ?? 'INTERNAL_ERROR', e.message ?? 'Request failed', e.details);
  }
  return data as T;
}

export const fmtDate = (d: string | null | undefined) => {
  if (!d) return '—';
  const dt = new Date(d.length === 10 ? d + 'T00:00:00' : d);
  return dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
};

export function dueLabel(due: string | null, asOf: string | undefined): { text: string; tone: 'red' | 'amber' | 'slate' | 'green' } {
  if (!due) return { text: 'No date', tone: 'slate' };
  if (!asOf) return { text: fmtDate(due), tone: 'slate' };
  const diff = Math.round((new Date(due + 'T00:00:00Z').getTime() - new Date(asOf + 'T00:00:00Z').getTime()) / 86400000);
  if (diff < 0) return { text: diff === -1 ? 'Yesterday' : `${Math.abs(diff)}d overdue`, tone: 'red' };
  if (diff === 0) return { text: 'Today', tone: 'amber' };
  if (diff === 1) return { text: 'Tomorrow', tone: 'amber' };
  if (diff <= 7) return { text: `In ${diff} days`, tone: 'amber' };
  return { text: fmtDate(due), tone: 'slate' };
}
