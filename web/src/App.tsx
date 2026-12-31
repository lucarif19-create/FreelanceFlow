import React, { createContext, useContext } from 'react';
import { Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, User } from './api';
import { Spinner } from './ui';
import { LoginPage, RegisterPage, ForgotPage, ResetPage } from './pages/Auth';
import DashboardPage from './pages/Dashboard';
import ClientsPage, { ClientDetailPage } from './pages/Clients';
import ProjectsPage, { ProjectDetailPage } from './pages/Projects';
import TasksPage, { TaskDetailPage } from './pages/Tasks';
import SettingsPage from './pages/Settings';

type SessionCtx = { user: User; refresh: () => void };
const Ctx = createContext<SessionCtx | null>(null);
export const useSession = () => {
  const c = useContext(Ctx);
  if (!c) throw new Error('no session');
  return c;
};

function Shell({ children }: { children: React.ReactNode }) {
  const { user } = useSession();
  const qc = useQueryClient();
  const nav = useNavigate();
  const loc = useLocation();
  const logout = async () => {
    await api('/auth/logout', { method: 'POST' });
    qc.clear();
    nav('/login');
  };
  const items = [
    { to: '/dashboard', label: 'Dashboard', icon: '◧' },
    { to: '/projects', label: 'Projects', icon: '▤' },
    { to: '/tasks', label: 'Tasks', icon: '✓' },
    { to: '/clients', label: 'Clients', icon: '◍' },
  ];
  return (
    <div className="min-h-full">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-line bg-white lg:flex">
        <div className="px-5 py-5">
          <Link to="/dashboard" className="text-lg font-semibold tracking-tight">FreelanceFlow</Link>
        </div>
        <nav className="flex-1 space-y-1 px-3">
          {items.map((i) => (
            <NavLink key={i.to} to={i.to}
              className={({ isActive }) => `flex items-center gap-3 rounded-lg px-3 py-2 text-sm ${isActive ? 'bg-blue-50 font-medium text-blue-700' : 'text-slate-600 hover:bg-slate-100'}`}>
              <span aria-hidden>{i.icon}</span>{i.label}
            </NavLink>
          ))}
        </nav>
        <div className="border-t border-line p-3">
          <Link to="/settings" className="block rounded-lg px-3 py-2 text-sm text-slate-600 hover:bg-slate-100">
            <div className="truncate font-medium text-slate-800">{user.display_name}</div>
            <div className="truncate text-xs text-slate-400">{user.email}</div>
          </Link>
          <button className="btn-ghost mt-1 w-full justify-start" onClick={logout}>Sign out</button>
        </div>
      </aside>

      <div className="lg:pl-60">
        <header className="sticky top-0 z-20 flex items-center justify-between border-b border-line bg-white/90 px-4 py-3 backdrop-blur lg:hidden">
          <Link to="/dashboard" className="font-semibold">FreelanceFlow</Link>
          <Link to="/settings" className="text-sm text-slate-600">Settings</Link>
        </header>
        <main className="mx-auto max-w-6xl px-4 pb-24 pt-5 lg:px-8 lg:pb-10">{children}</main>
      </div>

      <nav className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-white pb-[env(safe-area-inset-bottom)] lg:hidden">
        {items.map((i) => (
          <NavLink key={i.to} to={i.to}
            className={({ isActive }) => `flex flex-1 flex-col items-center gap-0.5 py-2.5 text-[11px] ${isActive ? 'text-blue-700' : 'text-slate-500'}`}>
            <span className="text-base" aria-hidden>{i.icon}</span>{i.label}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}

function Protected({ children }: { children: React.ReactNode }) {
  const { user } = useSession();
  const loc = useLocation();
  if (!user) return <Navigate to="/login" state={{ from: loc.pathname }} replace />;
  return <Shell>{children}</Shell>;
}

export default function App() {
  const qc = useQueryClient();
  const me = useQuery({ queryKey: ['me'], queryFn: () => api<{ user: User }>('/auth/me'), retry: false });
  const user = me.data?.user ?? null;
  const refresh = () => qc.invalidateQueries({ queryKey: ['me'] });

  if (me.isLoading) {
    return <div className="flex h-full items-center justify-center"><Spinner /></div>;
  }

  return (
    <Ctx.Provider value={{ user: user as User, refresh }}>
      <Routes>
        <Route path="/login" element={user ? <Navigate to="/dashboard" replace /> : <LoginPage />} />
        <Route path="/register" element={user ? <Navigate to="/dashboard" replace /> : <RegisterPage />} />
        <Route path="/forgot-password" element={<ForgotPage />} />
        <Route path="/reset-password" element={<ResetPage />} />
        <Route path="/" element={<Navigate to={user ? '/dashboard' : '/login'} replace />} />
        <Route path="/dashboard" element={<Protected><DashboardPage /></Protected>} />
        <Route path="/projects" element={<Protected><ProjectsPage /></Protected>} />
        <Route path="/projects/:id" element={<Protected><ProjectDetailPage /></Protected>} />
        <Route path="/clients" element={<Protected><ClientsPage /></Protected>} />
        <Route path="/clients/:id" element={<Protected><ClientDetailPage /></Protected>} />
        <Route path="/tasks" element={<Protected><TasksPage /></Protected>} />
        <Route path="/tasks/:id" element={<Protected><TaskDetailPage /></Protected>} />
        <Route path="/settings" element={<Protected><SettingsPage /></Protected>} />
        <Route path="*" element={<div className="p-10 text-center text-slate-500">Page not found</div>} />
      </Routes>
    </Ctx.Provider>
  );
}
