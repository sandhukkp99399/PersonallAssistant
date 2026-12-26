import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type * as T from '@pa/shared-types';
import { api, messageOf } from '../services/api';
import { toast } from '../stores/toast';

interface Kinds {
  tasks: T.Task;
  reminders: T.Reminder;
  events: T.CalendarEvent;
  goals: T.Goal;
  notes: T.Note;
  memory: T.Memory;
}

export function useList<K extends keyof Kinds>(kind: K, query: Record<string, string | number | undefined> = {}) {
  return useQuery({
    queryKey: [kind, query],
    queryFn: () => (api[kind].list as (q: object) => Promise<unknown>)({ limit: 100, ...query }) as Promise<T.Page<Kinds[K]>>,
    placeholderData: (p) => p,
  });
}
export function useCapabilities() {
  return useQuery({ queryKey: ['capabilities'], queryFn: api.capabilities, staleTime: 300_000 }).data;
}
/** Runs a change, refreshes everything it can affect, and reports the outcome. */
export function useAction<A, R>(fn: (a: A) => Promise<R>, keys: string[], done?: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      // A first load still in flight predates this change, and invalidating alone would reuse it.
      for (const k of [...keys, 'dashboard']) void qc.cancelQueries({ queryKey: [k] }).then(() => qc.invalidateQueries({ queryKey: [k] }));
      if (done) toast(done);
    },
    onError: (e) => toast(messageOf(e), 'error'),
  });
}
export function useDebounced<V>(value: V, ms = 300) {
  const [v, set] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => set(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}
