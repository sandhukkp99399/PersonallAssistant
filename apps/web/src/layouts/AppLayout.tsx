import {
  Brain,
  Calendar,
  CheckSquare,
  Files,
  History,
  House,
  type LucideIcon,
  Menu,
  MessageSquare,
  Search,
  Settings,
  Target,
} from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { Button, Modal } from '../components/ui';
import { Notifications } from '../features/Notifications';
import { useAction, useCapabilities } from '../hooks/data';
import { api } from '../services/api';
import { useUser } from '../stores/session';

const NAV: [string, string, LucideIcon][] = [
  ['/', 'Dashboard', House],
  ['/assistant', 'Assistant', MessageSquare],
  ['/search', 'Search', Search],
  ['/tasks', 'Tasks', CheckSquare],
  ['/calendar', 'Calendar', Calendar],
  ['/goals', 'Goals', Target],
  ['/files', 'Files', Files],
  ['/memory', 'Memory', Brain],
  ['/activity', 'Activity', History],
  ['/settings', 'Settings', Settings],
];
const PRIMARY = ['/', '/assistant', '/tasks', '/calendar'];
const Brand = () => (
  <span className="flex items-center gap-2 font-semibold">
    <img src="/icon.svg" alt="" className="size-7" />
    Personal Assistant
  </span>
);

function VerifyBanner() {
  const user = useUser();
  const canEmail = useCapabilities()?.email.available;
  const [hidden, hide] = useState(false);
  const send = useAction(() => api.auth.resendVerification(), [], 'Verification link sent');
  if (user.emailVerified || hidden || !canEmail) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b bg-sunken px-4 py-2 text-sm">
      <span className="flex-1">Verify {user.email} to receive reminders by email.</span>
      <Button small busy={send.isPending} onClick={() => send.mutate(undefined)}>
        Resend link
      </Button>
      <Button small variant="ghost" onClick={() => hide(true)}>
        Not now
      </Button>
    </div>
  );
}
export function AppLayout({ children }: { children: ReactNode }) {
  const [more, setMore] = useState(false);
  const { pathname } = useLocation();
  useEffect(() => setMore(false), [pathname]);
  const isMore = !PRIMARY.some((p) => (p === '/' ? pathname === '/' : pathname.startsWith(p)));
  return (
    <div className="flex h-dvh flex-col lg:flex-row">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-surface focus:p-3">
        Skip to content
      </a>
      <aside className="hidden w-60 shrink-0 flex-col border-r bg-surface lg:flex">
        <div className="flex items-center justify-between py-3 pr-2 pl-4">
          <Brand />
          <Bell on="desktop" />
        </div>
        <nav aria-label="Main" className="flex-1 space-y-0.5 overflow-y-auto px-2 py-2">
          {NAV.map(([to, text, Icon]) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              className={({ isActive }) =>
                `flex min-h-10 items-center gap-3 rounded-lg px-3 ${isActive ? 'bg-accent-soft font-medium text-accent' : 'text-muted hover:bg-sunken hover:text-ink'}`
              }
            >
              <Icon size={18} aria-hidden />
              {text}
            </NavLink>
          ))}
        </nav>
      </aside>
      <header className="flex h-14 shrink-0 items-center justify-between border-b bg-surface pr-2 pl-4 lg:hidden">
        <Brand />
        <Bell on="mobile" />
      </header>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <VerifyBanner />
        <main id="main" className="min-h-0 flex-1 overflow-y-auto">
          {children}
        </main>
      </div>
      <nav aria-label="Main" className="grid shrink-0 grid-cols-5 border-t bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden">
        {NAV.filter(([to]) => PRIMARY.includes(to)).map(([to, text, Icon]) => (
          <NavLink
            key={to}
            to={to}
            end={to === '/'}
            className={({ isActive }) =>
              `flex min-h-14 flex-col items-center justify-center gap-0.5 text-xs ${isActive ? 'font-medium text-accent' : 'text-muted'}`
            }
          >
            <Icon size={20} aria-hidden />
            {text}
          </NavLink>
        ))}
        <button
          type="button"
          onClick={() => setMore(true)}
          className={`flex min-h-14 flex-col items-center justify-center gap-0.5 text-xs ${isMore ? 'font-medium text-accent' : 'text-muted'}`}
        >
          <Menu size={20} aria-hidden />
          More
        </button>
      </nav>
      {more && (
        <Modal title="More" onClose={() => setMore(false)}>
          <div className="grid grid-cols-2 gap-2">
            {NAV.filter(([to]) => !PRIMARY.includes(to)).map(([to, text, Icon]) => (
              <NavLink key={to} to={to} onClick={() => setMore(false)} className="flex min-h-12 items-center gap-3 rounded-lg border px-3">
                <Icon size={18} aria-hidden />
                {text}
              </NavLink>
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
}
/** Only the visible bell is mounted, so browser notifications are never raised twice. */
function Bell({ on }: { on: 'mobile' | 'desktop' }) {
  const [small, set] = useState(() => !matchMedia('(min-width: 1024px)').matches);
  useEffect(() => {
    const m = matchMedia('(min-width: 1024px)');
    const f = () => set(!m.matches);
    m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, []);
  return small === (on === 'mobile') ? <Notifications /> : null;
}
