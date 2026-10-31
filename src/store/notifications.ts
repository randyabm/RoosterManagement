import { create } from 'zustand';
import { api } from '../api';

export type NotificationKind = 'sick' | 'absence' | 'no_show' | 'availability' | 'course_break' | 'offer_taken' | 'sms';

export interface StaffNotification {
  id: string;
  createdAt: string;
  kind: NotificationKind;
  title: string;
  body: string;
  link: { view: 'roster' | 'employees' | 'leave' | 'messages'; employeeId?: string; date?: string; shiftId?: string } | null;
  read: boolean;
}

interface Notifications {
  items: StaffNotification[];
  loaded: boolean;
  /** The newest one that arrived while the app was open, shown in the corner. */
  toast: StaffNotification | null;
  load(): Promise<void>;
  markRead(ids?: string[]): Promise<void>;
  dismissToast(): void;
}

/** Staff notifications (the bell): fetched on start and whenever the server says a new one was saved. */
export const useNotifications = create<Notifications>()((set, get) => ({
  items: [],
  loaded: false,
  toast: null,
  load: async () => {
    const items = await api<StaffNotification[]>('/api/notifications');
    const known = new Set(get().items.map((n) => n.id));
    const fresh = get().loaded ? items.find((n) => !n.read && !known.has(n.id)) : undefined;
    set({ items, loaded: true, ...(fresh ? { toast: fresh } : {}) });
  },
  markRead: async (ids) => {
    set((s) => ({ items: s.items.map((n) => (!ids || ids.includes(n.id) ? { ...n, read: true } : n)) }));
    await api('/api/notifications/read', ids ? { ids } : {});
  },
  dismissToast: () => set({ toast: null }),
}));
