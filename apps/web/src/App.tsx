import { lazy, Suspense, useEffect } from 'react';
import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { Button, Skeleton, Toaster } from './components/ui';
import { AppLayout } from './layouts/AppLayout';
import { ForgotPassword, Login, Register, ResetPassword, VerifyEmail } from './pages/Auth';
import { api } from './services/api';
import { useSession } from './stores/session';

const page = <K extends string>(load: () => Promise<Record<K, React.ComponentType>>, name: K) =>
  lazy(() => load().then((m) => ({ default: m[name] })));
const Dashboard = page(() => import('./pages/Dashboard'), 'Dashboard');
const Assistant = page(() => import('./pages/Assistant'), 'Assistant');
const Search = page(() => import('./pages/Search'), 'Search');
const Tasks = page(() => import('./pages/Tasks'), 'Tasks');
const Calendar = page(() => import('./pages/Calendar'), 'Calendar');
const Goals = page(() => import('./pages/Goals'), 'Goals');
const Files = page(() => import('./pages/Files'), 'Files');
const Memory = page(() => import('./pages/Memory'), 'Memory');
const Activity = page(() => import('./pages/Activity'), 'Activity');
const Settings = page(() => import('./pages/Settings'), 'Settings');

const restore = () =>
  api.auth.refresh().then(
    (r) => useSession.getState().set(r?.user ?? null),
    () => useSession.getState().fail(),
  );

function useAppearance() {
  const prefs = useSession((s) => s.user?.preferences);
  useEffect(() => {
    const root = document.documentElement;
    const theme = prefs?.theme ?? localStorage.getItem('theme') ?? 'system';
    localStorage.setItem('theme', theme);
    const dark = matchMedia('(prefers-color-scheme: dark)');
    const apply = () => (root.dataset.theme = theme === 'system' ? (dark.matches ? 'dark' : 'light') : theme);
    apply();
    root.dataset.large = String(!!prefs?.largeText);
    root.dataset.calm = String(!!prefs?.reduceMotion);
    dark.addEventListener('change', apply);
    return () => dark.removeEventListener('change', apply);
  }, [prefs?.theme, prefs?.largeText, prefs?.reduceMotion]);
}
function Private() {
  const user = useSession((s) => s.user);
  const loc = useLocation();
  return user ? (
    <AppLayout>
      <Suspense
        fallback={
          <div className="mx-auto max-w-5xl py-8">
            <Skeleton rows={5} />
          </div>
        }
      >
        <Outlet />
      </Suspense>
    </AppLayout>
  ) : (
    <Navigate to="/login" replace state={{ from: loc.pathname + loc.search }} />
  );
}
function Public() {
  const user = useSession((s) => s.user);
  const from = (useLocation().state as { from?: string } | null)?.from;
  return user ? <Navigate to={from ?? '/'} replace /> : <Outlet />;
}
export function App() {
  const status = useSession((s) => s.status);
  useAppearance();
  useEffect(() => void restore(), []);
  if (status === 'loading')
    return (
      <div className="mx-auto max-w-md pt-24">
        <Skeleton rows={4} />
      </div>
    );
  if (status === 'offline')
    return (
      <main className="mx-auto max-w-sm px-6 pt-32 text-center">
        <h1 className="text-xl font-semibold">Can’t reach the server</h1>
        <p className="mt-2 mb-5 text-muted">Check your connection. Your data is safe on the server.</p>
        <Button variant="primary" onClick={() => void restore()}>
          Try again
        </Button>
      </main>
    );
  return (
    <>
      <Routes>
        <Route element={<Public />}>
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
        </Route>
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/verify-email" element={<VerifyEmail />} />
        <Route element={<Private />}>
          <Route index element={<Dashboard />} />
          <Route path="/assistant/:id?" element={<Assistant />} />
          <Route path="/search" element={<Search />} />
          <Route path="/tasks" element={<Tasks />} />
          <Route path="/calendar" element={<Calendar />} />
          <Route path="/goals" element={<Goals />} />
          <Route path="/files" element={<Files />} />
          <Route path="/memory" element={<Memory />} />
          <Route path="/activity" element={<Activity />} />
          <Route path="/settings" element={<Settings />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <Toaster />
    </>
  );
}
