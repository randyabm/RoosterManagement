import { create } from 'zustand';
import { api, setUnauthorizedHandler } from '../api';
import type { CommandType } from '../domain/commands';
import { canRun, type Role } from '../domain/permissions';

export type { Role };

export interface User {
  id: string;
  email: string;
  name: string;
  role: Role;
  active: boolean;
  employeeId: string | null;
  /** Verified mobile number, or null. */
  phone: string | null;
}

interface Auth {
  status: 'loading' | 'setup' | 'login' | 'ready' | 'offline';
  user: User | null;
  check(): Promise<void>;
  login(email: string, password: string): Promise<void>;
  setup(name: string, email: string, password: string, demo: boolean): Promise<void>;
  logout(): Promise<void>;
  /** Updates the signed-in user after a change to their own account (e.g. a verified phone). */
  patchUser(patch: Partial<User>): void;
}

export const useAuth = create<Auth>()((set) => ({
  status: 'loading',
  user: null,
  check: async () => {
    try {
      const me = await api<{ user: User | null; needsSetup: boolean }>('/api/auth/me');
      set({ user: me.user, status: me.user ? 'ready' : me.needsSetup ? 'setup' : 'login' });
    } catch {
      set({ status: 'offline' });
    }
  },
  login: async (email, password) => {
    const { user } = await api<{ user: User }>('/api/auth/login', { email, password });
    set({ user, status: 'ready' });
  },
  setup: async (name, email, password, demo) => {
    const { user } = await api<{ user: User }>('/api/auth/setup', { name, email, password, demo });
    set({ user, status: 'ready' });
  },
  patchUser: (patch) => set((a) => ({ user: a.user ? { ...a.user, ...patch } : a.user })),
  logout: async () => {
    await api('/api/auth/logout', {});
    set({ user: null, status: 'login' });
  },
}));

setUnauthorizedHandler(() => useAuth.setState({ user: null, status: 'login' }));

export const can = {
  edit: (u: User | null) => u?.role === 'admin' || u?.role === 'manager',
  admin: (u: User | null) => u?.role === 'admin',
};

/** `can('generate')`: whether the signed-in user may run a command (the server checks the same rules). */
export function useCan(): (command: CommandType) => boolean {
  const role = useAuth((a) => a.user?.role);
  return (command) => canRun(role, command);
}
