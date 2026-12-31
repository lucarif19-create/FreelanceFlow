import React from 'react';

export const STATUS_TONE: Record<string, string> = {
  draft: 'bg-slate-100 text-slate-600',
  todo: 'bg-slate-100 text-slate-600',
  active: 'bg-blue-50 text-blue-700',
  in_progress: 'bg-blue-50 text-blue-700',
  on_hold: 'bg-amber-50 text-amber-700',
  blocked: 'bg-amber-50 text-amber-700',
  completed: 'bg-emerald-50 text-emerald-700',
  done: 'bg-emerald-50 text-emerald-700',
  cancelled: 'bg-slate-100 text-slate-500',
  archived: 'bg-slate-100 text-slate-500',
};

export const STATUS_LABEL: Record<string, string> = {
  draft: 'Draft', todo: 'To do', active: 'Active', in_progress: 'In progress', on_hold: 'On hold',
  blocked: 'Blocked', completed: 'Completed', done: 'Done', cancelled: 'Cancelled', archived: 'Archived',
};

export function StatusBadge({ status }: { status: string }) {
  return <span className={`chip ${STATUS_TONE[status] ?? 'bg-slate-100 text-slate-600'}`}>{STATUS_LABEL[status] ?? status}</span>;
}

export function DueChip({ due, asOf }: { due: string | null; asOf?: string }) {
  if (!due) return <span className="text-xs text-slate-400">No date</span>;
  const diff = asOf ? Math.round((new Date(due + 'T00:00:00Z').getTime() - new Date(asOf + 'T00:00:00Z').getTime()) / 86400000) : null;
  let text = new Date(due + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  let tone = 'text-slate-500';
  if (diff !== null) {
    if (diff < 0) { text = diff === -1 ? 'Yesterday' : `${Math.abs(diff)}d overdue`; tone = 'text-red-600 font-medium'; }
    else if (diff === 0) { text = 'Today'; tone = 'text-amber-600 font-medium'; }
    else if (diff === 1) { text = 'Tomorrow'; tone = 'text-amber-600'; }
    else if (diff <= 7) { text = `In ${diff} days`; tone = 'text-amber-600'; }
  }
  return <span className={`text-xs ${tone}`}>{text}</span>;
}

export function PriorityBadge({ priority }: { priority: string }) {
  const tone = priority === 'high' ? 'bg-red-50 text-red-700' : priority === 'low' ? 'bg-slate-100 text-slate-500' : 'bg-slate-100 text-slate-600';
  return <span className={`chip ${tone}`}>{priority}</span>;
}

export function EmptyState({ title, hint, action }: { title: string; hint?: string; action?: React.ReactNode }) {
  return (
    <div className="card p-10 text-center">
      <p className="text-sm font-medium text-slate-700">{title}</p>
      {hint && <p className="mt-1 text-sm text-slate-500">{hint}</p>}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}

export function Spinner() {
  return <div className="h-5 w-5 animate-spin rounded-full border-2 border-slate-200 border-t-brand" aria-label="Loading" />;
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="card p-6 text-center">
      <p className="text-sm text-red-600">{message}</p>
      {onRetry && <button className="btn-outline mt-3" onClick={onRetry}>Try again</button>}
    </div>
  );
}

export function Modal({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label={title}>
      <div className="w-full max-w-lg rounded-t-2xl bg-white p-5 shadow-xl sm:rounded-2xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-semibold">{title}</h2>
          <button className="btn-ghost px-2" onClick={onClose} aria-label="Close">✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block"><span className="label">{label}</span>{children}</label>;
}
