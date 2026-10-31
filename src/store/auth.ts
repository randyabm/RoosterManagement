import { create } from 'zustand';
import { api, setUnauthorizedHandler } from '../api';
import type { CommandType } from '../domain/commands';
import { canRun, profilesFor, type Role } from '../domain/permissions';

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
  /** The account's own role when signed in as another profile (`role`). */
  accountRole?: Role;
  /** Signed in with only their mobile: only the Employee profile. */
  phoneOnly?: true;
}

/** Profiles this person can work as now (e.g. Admin and Employee). */
export const profilesOf = (u: User): Role[] => (u.phoneOnly ? ['employee'] : profilesFor(u.accountRole ?? u.role, u.employeeId));

/** A sign-in or setup waiting for the code sent by SMS. */
export interface CodeStep {
  phone: string;
  /** Only in development without an SMS gateway. */
  devCode?: string;
}

type CodeAnswer = CodeStep & { needsCode: true; challenge?: string };

interface Auth {
  /** 'profile': signed in, choosing which profile to work as. */
  status: 'loading' | 'setup' | 'login' | 'profile' | 'ready' | 'offline';
  user: User | null;
  check(): Promise<void>;
  /** Resolves with the code step when an SMS code is needed to finish. */
  login(email: string, password: string): Promise<CodeStep | null>;
  verifyLogin(code: string): Promise<void>;
  /** Employee sign-in: sends a code by SMS to their mobile. */
  phoneLogin(phone: string): Promise<CodeStep>;
  verifyPhoneLogin(code: string): Promise<void>;
  setup(name: string, email: string, password: string, demo: boolean, code?: string): Promise<CodeStep | null>;
  /** Works as another of the person's profiles. */
  chooseProfile(role: Role): Promise<void>;
  /** Shows the profile picker again. */
  pickProfile(): void;
  logout(): Promise<void>;
  /** Updates the signed-in user after a change to their own account (e.g. a verified phone). */
  patchUser(patch: Partial<User>): void;
}

let challenge: string | null = null;

/** After an email and password sign-in, people with more than one profile choose one. */
const afterSignIn = (u: User): Auth['status'] => (profilesOf(u).length > 1 ? 'profile' : 'ready');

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
    const r = await api<{ user: User } | CodeAnswer>('/api/auth/login', { email, password });
    if ('needsCode' in r) {
      challenge = r.challenge ?? null;
      return { phone: r.phone, devCode: r.devCode };
    }
    set({ user: r.user, status: afterSignIn(r.user) });
    return null;
  },
  verifyLogin: async (code) => {
    const { user } = await api<{ user: User }>('/api/auth/login/verify', { challenge, code });
    challenge = null;
    set({ user, status: afterSignIn(user) });
  },
  phoneLogin: async (phone) => {
    const r = await api<CodeAnswer>('/api/auth/phone', { phone });
    challenge = r.challenge ?? null;
    return { phone: r.phone, devCode: r.devCode };
  },
  verifyPhoneLogin: async (code) => {
    const { user } = await api<{ user: User }>('/api/auth/phone/verify', { challenge, code });
    challenge = null;
    set({ user, status: 'ready' });
  },
  setup: async (name, email, password, demo, code) => {
    const r = await api<{ user: User } | CodeAnswer>('/api/auth/setup', { name, email, password, demo, code });
    if ('needsCode' in r) return { phone: r.phone, devCode: r.devCode };
    set({ user: r.user, status: 'ready' });
    return null;
  },
  chooseProfile: async (role) => {
    const { user } = await api<{ user: User }>('/api/auth/profile', { role });
    set({ user, status: 'ready' });
  },
  pickProfile: () => set({ status: 'profile' }),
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
