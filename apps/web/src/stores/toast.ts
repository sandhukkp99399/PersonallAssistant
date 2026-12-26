import { create } from 'zustand';
export interface Toast {
  id: number;
  text: string;
  tone: 'ok' | 'error';
}
export const useToasts = create<{ items: Toast[] }>(() => ({ items: [] }));
let n = 0;
export function toast(text: string, tone: Toast['tone'] = 'ok') {
  const id = ++n;
  useToasts.setState((s) => ({ items: [...s.items.slice(-2), { id, text, tone }] }));
  setTimeout(() => useToasts.setState((s) => ({ items: s.items.filter((t) => t.id !== id) })), tone === 'error' ? 7000 : 4000);
}
