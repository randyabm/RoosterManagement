import { Bell, CalendarClock, GraduationCap, Hand, MessageSquare, Thermometer, UserX, X } from 'lucide-react';
import { useEffect, useRef, useState, type ComponentType } from 'react';
import { periodStartFor } from '../domain/dates';
import { useNotifications, type NotificationKind, type StaffNotification } from '../store/notifications';
import { useAuth } from '../store/auth';
import { useStore } from '../store/useStore';
import { useUi } from '../store/ui';

const ICON: Record<NotificationKind, { icon: ComponentType<{ size?: number; className?: string }>; color: string }> = {
  sick: { icon: Thermometer, color: 'text-red-600' },
  absence: { icon: UserX, color: 'text-red-600' },
  no_show: { icon: UserX, color: 'text-red-600' },
  availability: { icon: CalendarClock, color: 'text-blue-600' },
  course_break: { icon: GraduationCap, color: 'text-violet-600' },
  offer_taken: { icon: Hand, color: 'text-emerald-600' },
  sms: { icon: MessageSquare, color: 'text-slate-600' },
};

function ago(iso: string): string {
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}

/** Goes to what the notification is about and marks it read; from the employee view, back to their staff profile first. */
async function open(n: StaffNotification) {
  void useNotifications.getState().markRead([n.id]);
  const user = useAuth.getState().user;
  if (user?.role === 'employee' && user.accountRole && user.accountRole !== 'employee') await useAuth.getState().chooseProfile(user.accountRole);
  const ui = useUi.getState();
  const link = n.link;
  if (!link) return;
  if (link.view === 'roster' && link.date) {
    const { periodAnchor, periodDays } = useStore.getState().settings;
    ui.openPeriod(periodStartFor(link.date, periodAnchor, periodDays), ui.rosterMode);
    // Straight to finding cover for the shift.
    if (link.shiftId) useUi.setState({ focusShift: link.shiftId });
  } else if (link.view === 'employees') useUi.setState({ view: 'employees', focusEmployee: link.employeeId ?? null });
  else ui.setView(link.view);
}

function Item({ n, onOpen }: { n: StaffNotification; onOpen: () => void }) {
  const { icon: Icon, color } = ICON[n.kind] ?? ICON.sms;
  return (
    <button onClick={onOpen} className={`flex w-full items-start gap-2.5 border-t border-slate-100 px-3 py-2.5 text-left first:border-t-0 hover:bg-slate-50 ${n.read ? '' : 'bg-blue-50/40'}`}>
      <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${n.read ? 'bg-transparent' : 'bg-blue-600'}`} />
      <Icon size={16} className={`mt-0.5 shrink-0 ${color}`} />
      <span className="min-w-0 flex-1">
        <span className={`block text-sm ${n.read ? 'text-slate-700' : 'font-semibold text-slate-900'}`}>{n.title}</span>
        {n.body && <span className="block truncate text-xs text-slate-500">{n.body}</span>}
        <span className="block text-[11px] text-slate-400">{ago(n.createdAt)}</span>
      </span>
    </button>
  );
}

/** The bell in the menu: unread count and the list of notifications. */
export function NotificationBell({ wide, compact }: { wide: string; compact?: boolean }) {
  const items = useNotifications((s) => s.items);
  const [show, setShow] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const unread = items.filter((n) => !n.read).length;
  useEffect(() => {
    if (!show) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setShow(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [show]);
  return (
    <div ref={ref} className={compact ? 'relative' : 'relative px-2 pb-2'}>
      <button
        onClick={() => setShow((v) => !v)}
        className={`flex items-center gap-3 rounded-lg text-sm font-medium transition ${compact ? 'p-2' : 'w-full px-3 py-2'} ${show ? 'bg-blue-50 text-blue-700' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'}`}
        title="Notifications"
      >
        <span className="relative">
          <Bell size={18} />
          {unread > 0 && <span className="absolute -top-1.5 -right-1.5 rounded-full bg-red-500 px-1 text-[10px] font-bold leading-4 text-white">{unread > 99 ? '99+' : unread}</span>}
        </span>
        <span className={`flex-1 text-left ${wide}`}>Notifications</span>
      </button>
      {show && (
        <div
          className={`absolute z-40 w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-slate-200 bg-white shadow-lg ${compact ? 'top-full right-0 mt-1' : 'top-0 left-full ml-2'}`}
        >
          <div className="flex items-center gap-2 border-b border-slate-200 px-3 py-2">
            <span className="flex-1 text-sm font-semibold text-slate-900">Notifications</span>
            {unread > 0 && (
              <button className="text-xs font-medium text-blue-600 hover:underline" onClick={() => void useNotifications.getState().markRead()}>
                Mark all read
              </button>
            )}
          </div>
          <div className="max-h-[70vh] overflow-y-auto">
            {items.length === 0 ? (
              <p className="px-3 py-6 text-center text-sm text-slate-500">Nothing yet. Sick reports, availability changes and course breaks show up here.</p>
            ) : (
              items.map((n) => (
                <Item
                  key={n.id}
                  n={n}
                  onOpen={() => {
                    void open(n);
                    setShow(false);
                  }}
                />
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** A new notification pops up in the corner while the app is open, on any page. */
export function NotificationToast() {
  const toast = useNotifications((s) => s.toast);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => useNotifications.getState().dismissToast(), 12_000);
    return () => clearTimeout(t);
  }, [toast]);
  if (!toast) return null;
  const { icon: Icon, color } = ICON[toast.kind] ?? ICON.sms;
  return (
    <div className="fixed right-4 bottom-4 z-50 flex w-80 items-start gap-3 rounded-xl border border-slate-200 bg-white p-3 shadow-lg" role="status">
      <Icon size={18} className={`mt-0.5 shrink-0 ${color}`} />
      <button
        className="min-w-0 flex-1 text-left"
        onClick={() => {
          void open(toast);
          useNotifications.getState().dismissToast();
        }}
      >
        <span className="block text-sm font-semibold text-slate-900">{toast.title}</span>
        {toast.body && <span className="block text-xs text-slate-500">{toast.body}</span>}
        <span className="mt-0.5 block text-xs font-medium text-blue-600">View</span>
      </button>
      <button onClick={() => useNotifications.getState().dismissToast()} aria-label="Dismiss" className="text-slate-400 hover:text-slate-700">
        <X size={14} />
      </button>
    </div>
  );
}
