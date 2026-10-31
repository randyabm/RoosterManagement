import { Briefcase, CalendarClock, CalendarCog, CalendarHeart, CalendarRange, ClipboardList, History, LifeBuoy, LogOut, Repeat2, MessageSquare, PanelLeftClose, PanelLeftOpen, Plane, Repeat, Settings as SettingsIcon, Users, X } from 'lucide-react';
import { useEffect, useMemo, type ComponentType } from 'react';
import { periodStartFor, todayISO } from './domain/dates';
import { findIssues, sortIssues } from './domain/issues';
import { profilesOf, useAuth, type User } from './store/auth';
import { useData } from './store/hooks';
import { subscribeToChanges, useStore } from './store/useStore';
import { AuthScreen } from './views/AuthScreen';
import { NotificationBell, NotificationToast } from './components/Notifications';
import { useUi, type View } from './store/ui';
import { EmployeePortal } from './views/EmployeePortal';
import { HistoryView } from './views/HistoryView';
import { HolidaysView } from './views/HolidaysView';
import { PlanningView } from './views/PlanningView';
import { LogView } from './views/LogView';
import { MessagesView } from './views/MessagesView';
import { EmployeesView } from './views/EmployeesView';
import { LeaveView } from './views/LeaveView';
import { PositionsView } from './views/PositionsView';
import { RecurringView } from './views/RecurringView';
import { CoverageView } from './views/CoverageView';
import { RosterView } from './views/RosterView';
import { SettingsView } from './views/SettingsView';

/** Pages for planning and setting up rosters; supervisors only run the day, so they don't see them. */
const PLANNING_ONLY: View[] = ['planning', 'positions', 'recurring'];

const NAV: { id: View; label: string; icon: ComponentType<{ size?: number }> }[] = [
  { id: 'roster', label: 'Roster', icon: CalendarRange },
  { id: 'coverage', label: 'Coverage', icon: LifeBuoy },
  { id: 'planning', label: 'Planning', icon: CalendarCog },
  { id: 'log', label: 'Incident log', icon: ClipboardList },
  { id: 'history', label: 'History', icon: History },
  { id: 'employees', label: 'Employees', icon: Users },
  { id: 'positions', label: 'Positions', icon: Briefcase },
  { id: 'recurring', label: 'Fixed shifts', icon: Repeat },
  { id: 'leave', label: 'Leave', icon: Plane },
  { id: 'messages', label: 'Messages', icon: MessageSquare },
  { id: 'holidays', label: 'Public holidays', icon: CalendarHeart },
  { id: 'settings', label: 'Settings', icon: SettingsIcon },
];

export default function App() {
  const status = useAuth((a) => a.status);
  const user = useAuth((a) => a.user);
  const loaded = useStore((s) => s.loaded);

  useEffect(() => {
    void useAuth.getState().check();
  }, []);

  useEffect(() => {
    if (status !== 'ready' || !user) return;
    void useStore.getState().load();
    return subscribeToChanges(user.id);
  }, [status, user]);

  if (status !== 'ready' || !user) return <AuthScreen />;
  if (!loaded) return <div className="flex h-full items-center justify-center text-sm text-slate-500">Loading roster…</div>;
  if (user.role === 'employee') return <EmployeePortal user={user} />;
  return <Shell user={user} />;
}

function Shell({ user }: { user: User }) {
  const current = useUi((u) => u.view);
  // Messages can be about people's health, so viewers don't see them.
  const nav = NAV.filter((n) => (user.role !== 'supervisor' || !PLANNING_ONLY.includes(n.id)) && (user.role !== 'viewer' || (n.id !== 'messages' && n.id !== 'coverage')));
  const view = nav.some((n) => n.id === current) ? current : 'roster';
  const setView = useUi((u) => u.setView);
  const collapsed = useUi((u) => u.navCollapsed);
  // Labels only show on wide screens, and never while the navigation is collapsed.
  const wide = (cls: 'md:block' | 'md:inline') => (collapsed ? 'hidden' : `hidden ${cls}`);
  const data = useData();
  const uncovered = useMemo(() => {
    const ps = periodStartFor(todayISO(), data.settings.periodAnchor, data.settings.periodDays);
    return sortIssues(data, findIssues(data, ps)).active.filter((i) => i.severity === 'high').length;
  }, [data]);

  return (
    <div className="flex min-h-full">
      <nav className={`sticky top-0 z-[35] flex h-dvh w-16 shrink-0 flex-col border-r border-slate-200 bg-white ${collapsed ? '' : 'md:w-56'}`}>
        <div className="flex items-center gap-2 px-4 py-4">
          <CalendarClock className="shrink-0 text-blue-600" size={22} />
          <div className={`min-w-0 ${wide('md:block')}`}>
            <div className="text-sm font-bold leading-tight text-slate-900">Roster Manager</div>
            <div className="truncate text-[11px] text-slate-500">{data.settings.businessName}</div>
          </div>
        </div>
        {user.role !== 'viewer' && <NotificationBell wide={wide('md:inline')} />}
        {/* The pages scroll on their own when the screen is short (a phone on its side). */}
        <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2">
          {nav.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setView(id)}
              className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition ${
                view === id ? 'bg-blue-50 text-blue-700' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
              title={label}
            >
              <Icon size={18} />
              <span className={`flex-1 text-left ${wide('md:inline')}`}>{label}</span>
              {id === 'roster' && uncovered > 0 && (
                <span className={`rounded-full bg-red-500 px-1.5 text-[10px] font-bold text-white ${wide('md:inline')}`}>{uncovered}</span>
              )}
            </button>
          ))}
        </div>
        <div className="px-2 pb-1">
          <button
            onClick={() => useUi.getState().toggleNav()}
            className="hidden w-full items-center gap-3 rounded-lg px-3 py-1.5 text-xs text-slate-500 hover:bg-slate-100 hover:text-slate-900 md:flex"
            title={collapsed ? 'Expand menu' : 'Collapse menu'}
          >
            {collapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />} <span className={wide('md:inline')}>Collapse menu</span>
          </button>
        </div>
        <div className="border-t border-slate-200 px-2 py-3">
          <div className={`px-2 ${wide('md:block')}`}>
            <div className="truncate text-xs font-medium text-slate-800">{user.name}</div>
            <div className="text-[10px] capitalize text-slate-400">{user.role}</div>
          </div>
          {profilesOf(user).length > 1 && (
            <button
              onClick={() => useAuth.getState().pickProfile()}
              className="mt-1 flex w-full items-center gap-3 rounded-lg px-3 py-1.5 text-xs text-slate-500 hover:bg-slate-100 hover:text-slate-900"
              title="Switch profile"
            >
              <Repeat2 size={15} /> <span className={wide('md:inline')}>Switch profile</span>
            </button>
          )}
          <button
            onClick={() => void useAuth.getState().logout()}
            className="mt-1 flex w-full items-center gap-3 rounded-lg px-3 py-1.5 text-xs text-slate-500 hover:bg-slate-100 hover:text-slate-900"
            title="Sign out"
          >
            <LogOut size={15} /> <span className={wide('md:inline')}>Sign out</span>
          </button>
        </div>
      </nav>
      <main className="min-w-0 flex-1 p-4 md:p-6">
        {user.role === 'viewer' && <p className="mb-4 rounded-lg bg-slate-100 px-3 py-2 text-xs text-slate-600">You have read-only access.</p>}
        <ErrorBanner />
        <NotificationToast />
        {view === 'roster' && <RosterView />}
        {view === 'planning' && <PlanningView />}
        {view === 'log' && <LogView />}
        {view === 'history' && <HistoryView />}
        {view === 'employees' && <EmployeesView />}
        {view === 'positions' && <PositionsView />}
        {view === 'recurring' && <RecurringView />}
        {view === 'leave' && <LeaveView />}
        {view === 'holidays' && <HolidaysView />}
        {view === 'messages' && <MessagesView />}
        {view === 'coverage' && <CoverageView />}
        {view === 'settings' && <SettingsView />}
      </main>
    </div>
  );
}

function ErrorBanner() {
  const error = useStore((s) => s.error);
  if (!error) return null;
  return (
    <div className="mb-4 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
      <span className="flex-1">Couldn't save: {error}</span>
      <button onClick={() => useStore.getState().clearError()} aria-label="Dismiss" className="rounded p-0.5 hover:bg-red-100">
        <X size={14} />
      </button>
    </div>
  );
}
