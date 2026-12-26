import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Bell, Calendar, CheckSquare, Hand, MessageSquare, SendHorizontal, Target } from 'lucide-react';
import { DateTime } from 'luxon';
import { type ReactNode, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { DashboardData } from '@pa/shared-types';
import { Async, Meter, Page } from '../components/ui';
import { useCapabilities } from '../hooks/data';
import { api } from '../services/api';
import { sendChat, useChat } from '../stores/chat';
import { useUser, useZone } from '../stores/session';
import { ago, when } from '../utils/format';
import { TaskRow } from './Tasks';

function Panel({ title, to, children, className = '' }: { title: string; to?: string; children: ReactNode; className?: string }) {
  return (
    <section className={`card min-w-0 ${className}`}>
      <div className="flex items-center justify-between px-4 pt-3.5 pb-2">
        <h2 className="font-semibold">{title}</h2>
        {to && (
          <Link to={to} aria-label={`Open ${title.toLowerCase()}`} className="rounded p-1.5 text-muted hover:text-ink">
            <ArrowRight size={16} />
          </Link>
        )}
      </div>
      {children}
    </section>
  );
}
const Quiet = ({ children }: { children: ReactNode }) => <p className="px-4 pb-4 text-sm text-muted">{children}</p>;

function Ask() {
  const [text, setText] = useState('');
  const go = useNavigate();
  const caps = useCapabilities();
  const busy = useChat((s) => !!s.live);
  if (caps && !caps.ai.available)
    return (
      <p className="card mb-5 px-4 py-3 text-muted">
        The assistant isn’t connected yet. Add an AI provider to the server to start chatting. Tasks, calendar, goals, files and notes work
        without it.
      </p>
    );
  return (
    <form
      className="card mb-5 flex items-center gap-2 p-2 pl-4 focus-within:border-accent"
      onSubmit={(e) => {
        e.preventDefault();
        if (!text.trim() || busy) return;
        void sendChat({ content: text.trim() });
        go('/assistant');
      }}
    >
      <input
        aria-label="Ask the assistant"
        placeholder="Ask, plan or add something"
        className="min-w-0 flex-1 bg-transparent py-1.5 text-base outline-none"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <button
        type="submit"
        aria-label="Send"
        disabled={!text.trim() || busy}
        className="flex size-10 items-center justify-center rounded-lg bg-accent text-on-accent disabled:opacity-40"
      >
        <SendHorizontal size={17} />
      </button>
    </form>
  );
}
function Progress({ stats }: { stats: DashboardData['stats'] }) {
  const label = (d: string) => DateTime.fromISO(d).toFormat('d LLL');
  const any = stats.daily.some((d) => d.completed);
  return (
    <Panel title="Completed tasks" className="lg:col-span-2">
      <div className="flex flex-wrap gap-x-8 gap-y-2 px-4 pb-3">
        {(
          [
            ['Today', stats.completedToday],
            ['This week', stats.completedThisWeek],
            ['Still open', stats.openTasks],
          ] as const
        ).map(([k, n]) => (
          <div key={k}>
            <div className="text-2xl font-semibold">{n}</div>
            <div className="text-sm text-muted">{k}</div>
          </div>
        ))}
      </div>
      {any ? (
        <>
          <div className="h-40 pr-4" aria-hidden>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={stats.daily} margin={{ top: 4, right: 0, bottom: 0, left: -12 }}>
                <CartesianGrid vertical={false} stroke="var(--line)" />
                <XAxis
                  dataKey="date"
                  tickFormatter={label}
                  interval="preserveStartEnd"
                  minTickGap={28}
                  tickLine={false}
                  axisLine={{ stroke: 'var(--line)' }}
                  tick={{ fill: 'var(--muted)', fontSize: 12 }}
                />
                <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={40} tick={{ fill: 'var(--muted)', fontSize: 12 }} />
                <Tooltip
                  cursor={{ fill: 'var(--sunken)' }}
                  labelFormatter={(d) => label(String(d))}
                  formatter={(n) => [String(n), 'Completed']}
                  contentStyle={{ background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 8, color: 'var(--ink)' }}
                  itemStyle={{ color: 'var(--ink)' }}
                />
                <Bar dataKey="completed" fill="var(--accent)" radius={[4, 4, 0, 0]} maxBarSize={22} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <details className="px-4 pt-1 pb-3 text-sm text-muted">
            <summary>View as table</summary>
            <table className="mt-2">
              <thead>
                <tr>
                  <th className="pr-6 text-left font-medium">Day</th>
                  <th className="text-left font-medium">Completed</th>
                </tr>
              </thead>
              <tbody>
                {stats.daily.map((d) => (
                  <tr key={d.date}>
                    <td className="pr-6">{label(d.date)}</td>
                    <td>{d.completed}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </>
      ) : (
        <Quiet>Tasks you finish over the next two weeks will be charted here.</Quiet>
      )}
    </Panel>
  );
}
export function Dashboard() {
  const user = useUser();
  const tz = useZone();
  const query = useQuery({ queryKey: ['dashboard'], queryFn: api.dashboard, refetchInterval: 60_000 });
  const now = DateTime.now().setZone(tz);
  const greeting = now.hour < 5 ? 'Good evening' : now.hour < 12 ? 'Good morning' : now.hour < 18 ? 'Good afternoon' : 'Good evening';
  return (
    <Page title={`${greeting}, ${user.name.split(' ')[0]}`} intro={now.toLocaleString({ weekday: 'long', day: 'numeric', month: 'long' })}>
      <Ask />
      <Async query={query} rows={6}>
        {(d) => (
          <div className="grid gap-4 lg:grid-cols-3">
            {d.pendingActions > 0 && (
              <Link
                to="/activity"
                className="flex items-center gap-3 rounded-xl border border-ask-line bg-ask-soft px-4 py-3 font-medium text-ask lg:col-span-3"
              >
                <Hand size={18} aria-hidden />
                {d.pendingActions === 1 ? '1 action is' : `${d.pendingActions} actions are`} waiting for your approval
                <ArrowRight size={16} className="ml-auto" aria-hidden />
              </Link>
            )}
            <Panel title="Today" to="/tasks" className="lg:col-span-2">
              {d.overdueCount > 0 && <p className="px-4 pb-1 text-sm text-danger">{d.overdueCount} overdue</p>}
              {d.todayTasks.length ? (
                <ul className="divide-y border-t">
                  {d.todayTasks.map((t) => (
                    <TaskRow key={t._id} task={t} />
                  ))}
                </ul>
              ) : (
                <Quiet>
                  <CheckSquare size={15} className="mr-1.5 inline" aria-hidden />
                  Nothing due today. {d.stats.openTasks > 0 && `${d.stats.openTasks} open with no date or due later.`}
                </Quiet>
              )}
            </Panel>
            <Panel title="Coming up" to="/calendar">
              {d.events.length || d.reminders.length ? (
                <ul className="space-y-3 px-4 pb-4">
                  {[
                    ...d.events.map((e) => ({ id: e._id, title: e.title, at: e.startAt, Icon: Calendar })),
                    ...d.reminders.map((r) => ({ id: r._id, title: r.title, at: r.nextRunAt!, Icon: Bell })),
                  ]
                    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
                    .slice(0, 7)
                    .map(({ id, title, at, Icon }) => (
                      <li key={id} className="flex gap-2.5">
                        <Icon size={16} className="mt-1 shrink-0 text-muted" aria-hidden />
                        <div className="min-w-0">
                          <p className="truncate">{title}</p>
                          <p className="text-sm text-muted">{when(at, tz)}</p>
                        </div>
                      </li>
                    ))}
                </ul>
              ) : (
                <Quiet>No events or reminders in the next week.</Quiet>
              )}
            </Panel>
            <Progress stats={d.stats} />
            <Panel title="Active goals" to="/goals">
              {d.goals.length ? (
                <ul className="space-y-3.5 px-4 pb-4">
                  {d.goals.map((g) => (
                    <li key={g._id}>
                      <div className="flex justify-between gap-3">
                        <span className="truncate">{g.title}</span>
                        <span className="text-muted tabular-nums">{g.progress}%</span>
                      </div>
                      <Meter value={g.progress} label={g.title} />
                    </li>
                  ))}
                </ul>
              ) : (
                <Quiet>
                  <Target size={15} className="mr-1.5 inline" aria-hidden />
                  Set a goal to track progress here.
                </Quiet>
              )}
            </Panel>
            <Panel title="Recent conversations" to="/assistant" className="lg:col-span-3">
              {d.conversations.length ? (
                <ul className="divide-y border-t">
                  {d.conversations.map((c) => (
                    <li key={c._id}>
                      <Link to={`/assistant/${c._id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-sunken">
                        <MessageSquare size={16} className="shrink-0 text-muted" aria-hidden />
                        <span className="flex-1 truncate">{c.title}</span>
                        <span className="text-sm text-muted">{ago(c.updatedAt)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <Quiet>Conversations with the assistant will appear here.</Quiet>
              )}
            </Panel>
          </div>
        )}
      </Async>
    </Page>
  );
}
