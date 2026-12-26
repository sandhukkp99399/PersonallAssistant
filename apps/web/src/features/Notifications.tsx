import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Empty, IconButton } from '../components/ui';
import { api } from '../services/api';
import { useUser } from '../stores/session';
import { ago } from '../utils/format';

export function Notifications() {
  const [open, setOpen] = useState(false);
  const { preferences } = useUser();
  const go = useNavigate();
  const qc = useQueryClient();
  const box = useRef<HTMLDivElement>(null);
  const newest = useRef<string | null>(null);
  const { data } = useQuery({
    queryKey: ['notifications'],
    queryFn: () => api.notifications.list({ limit: 20 }),
    refetchInterval: 15_000,
    refetchIntervalInBackground: true,
  });

  useEffect(() => {
    if (!data) return;
    const since = newest.current;
    newest.current = data.items[0]?.createdAt ?? '';
    if (since === null) return; // first load: do not announce old items
    const fresh = data.items.filter((n) => n.createdAt > since);
    if (!fresh.length) return;
    void qc.invalidateQueries({ queryKey: ['reminders'] });
    if (preferences.notifications.browser && 'Notification' in window && Notification.permission === 'granted')
      for (const n of fresh.slice(0, 3)) {
        const note = new Notification(n.title, { body: n.message, tag: n._id, icon: '/icon.svg' });
        note.onclick = () => {
          window.focus();
          go(n.link);
        };
      }
  }, [data, preferences.notifications.browser, go, qc]);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  const refresh = () => qc.invalidateQueries({ queryKey: ['notifications'] });
  const unread = data?.unread ?? 0;
  return (
    <div ref={box} className="relative">
      <IconButton
        label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
        icon={Bell}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      />
      {unread > 0 && (
        <span
          aria-hidden
          className="pointer-events-none absolute top-0.5 right-0 flex h-[1.125rem] min-w-[1.125rem] items-center justify-center rounded-full bg-danger px-1 text-[0.6875rem] font-semibold text-bg"
        >
          {unread > 9 ? '9+' : unread}
        </span>
      )}
      {open && (
        <div className="fixed inset-x-3 top-14 z-40 overflow-hidden rounded-xl border bg-surface shadow-xl sm:absolute sm:inset-x-auto sm:top-full sm:right-0 sm:w-96 lg:right-auto lg:left-0">
          <div className="flex items-center justify-between border-b py-2 pr-2 pl-4">
            <h2 className="font-semibold">Notifications</h2>
            <Button small variant="ghost" disabled={!unread} onClick={() => void api.notifications.readAll().then(refresh)}>
              Mark all read
            </Button>
          </div>
          <div className="max-h-96 overflow-y-auto">
            {data?.items.length ? (
              <ul className="divide-y">
                {data.items.map((n) => (
                  <li key={n._id}>
                    <button
                      type="button"
                      className="flex w-full gap-3 px-4 py-3 text-left hover:bg-sunken"
                      onClick={() => {
                        setOpen(false);
                        go(n.link);
                        if (!n.readAt) void api.notifications.read(n._id).then(refresh);
                      }}
                    >
                      <span className={`mt-2 size-2 shrink-0 rounded-full ${n.readAt ? '' : 'bg-accent'}`} />
                      <span className="min-w-0">
                        <span className={`block ${n.readAt ? '' : 'font-medium'}`}>{n.title}</span>
                        <span className="block text-sm text-muted">{n.message}</span>
                        <span className="text-sm text-muted">{ago(n.createdAt)}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <Empty icon={Bell} title="Nothing new">
                Reminders and deadlines will show up here.
              </Empty>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
