import { create } from 'zustand';
import type { User } from '@pa/shared-types';

interface SessionState {
  user: User | null;
  status: 'loading' | 'ready' | 'offline';
  set: (u: User | null) => void;
  fail: () => void;
}
export const useSession = create<SessionState>((set) => ({
  user: null,
  status: 'loading',
  set: (user) => set({ user, status: 'ready' }),
  fail: () => set({ status: 'offline' }),
}));
export const useUser = () => useSession((s) => s.user)!;
export const useZone = () => useSession((s) => s.user?.timezone ?? 'UTC');
