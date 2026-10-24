import { Briefcase, CalendarClock, CalendarRange, ClipboardList, History, Plane, Repeat, Settings as SettingsIcon, Users } from 'lucide-react';
import { useMemo, type ComponentType } from 'react';
import { periodStartFor, todayISO } from './domain/dates';
import { findIssues } from './domain/issues';
import { useData } from './store/hooks';
import { useUi, type View } from './store/ui';
import { HistoryView } from './views/HistoryView';
import { LogView } from './views/LogView';
import { EmployeesView } from './views/EmployeesView';
import { LeaveView } from './views/LeaveView';
import { PositionsView } from './views/PositionsView';
import { RecurringView } from './views/RecurringView';
import { RosterView } from './views/RosterView';
import { SettingsView } from './views/SettingsView';

const NAV: { id: View; label: string; icon: ComponentType<{ size?: number }> }[] = [
  { id: 'roster', label: 'Roster', icon: CalendarRange },
  { id: 'log', label: 'Incident log', icon: ClipboardList },
  { id: 'history', label: 'History', icon: History },
  { id: 'employees', label: 'Employees', icon: Users },
  { id: 'positions', label: 'Positions', icon: Briefcase },
  { id: 'recurring', label: 'Fixed shifts', icon: Repeat },
  { id: 'leave', label: 'Leave', icon: Plane },
  { id: 'settings', label: 'Settings', icon: SettingsIcon },
];

export default function App() {
  const view = useUi((u) => u.view);
  const setView = useUi((u) => u.setView);
  const data = useData();
  const uncovered = useMemo(() => {
    const ps = periodStartFor(todayISO(), data.settings.periodAnchor, data.settings.periodDays);
    return findIssues(data, ps).filter((i) => i.severity === 'high').length;
  }, [data]);

  return (
    <div className="flex min-h-full">
      <nav className="sticky top-0 flex h-screen w-16 shrink-0 flex-col border-r border-slate-200 bg-white md:w-56">
        <div className="flex items-center gap-2 px-4 py-4">
          <CalendarClock className="shrink-0 text-blue-600" size={22} />
          <div className="hidden min-w-0 md:block">
            <div className="text-sm font-bold leading-tight text-slate-900">Roster Manager</div>
            <div className="truncate text-[11px] text-slate-500">{data.settings.businessName}</div>
          </div>
        </div>
        <div className="flex flex-1 flex-col gap-0.5 px-2">
          {NAV.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setView(id)}
              className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition ${
                view === id ? 'bg-blue-50 text-blue-700' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }`}
              title={label}
            >
              <Icon size={18} />
              <span className="hidden flex-1 text-left md:inline">{label}</span>
              {id === 'roster' && uncovered > 0 && (
                <span className="hidden rounded-full bg-red-500 px-1.5 text-[10px] font-bold text-white md:inline">{uncovered}</span>
              )}
            </button>
          ))}
        </div>
        <div className="hidden px-4 py-3 text-[10px] text-slate-400 md:block">Data saved in this browser</div>
      </nav>
      <main className="min-w-0 flex-1 p-4 md:p-6">
        {view === 'roster' && <RosterView />}
        {view === 'log' && <LogView />}
        {view === 'history' && <HistoryView />}
        {view === 'employees' && <EmployeesView />}
        {view === 'positions' && <PositionsView />}
        {view === 'recurring' && <RecurringView />}
        {view === 'leave' && <LeaveView />}
        {view === 'settings' && <SettingsView />}
      </main>
    </div>
  );
}
