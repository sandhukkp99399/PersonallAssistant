import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Check, CircleCheck, CircleX, Hand, Pencil, Send, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import type { ActionRequest } from '@pa/shared-types';
import * as v from '@pa/shared-validation';
import { Button, Field } from '../components/ui';
import { api, messageOf } from '../services/api';
import { useZone } from '../stores/session';
import { ago, toInput, when, words } from '../utils/format';

const DATES = ['dueDate', 'scheduledAt', 'startAt', 'endAt', 'targetDate'];
const LONG = ['description', 'content', 'body'];
const OPTIONS: Record<string, readonly string[]> = {
  priority: v.PRIORITIES,
  recurrence: v.RECURRENCES,
  kind: v.NOTE_KINDS,
  category: v.MEMORY_CATEGORIES,
};
const LABELS: Record<string, string> = {
  dueDate: 'Due',
  scheduledAt: 'Remind me at',
  startAt: 'Starts',
  endAt: 'Ends',
  targetDate: 'Target date',
  recurrence: 'Repeats',
  body: 'Message',
  content: 'Content',
  url: 'Link',
};
const label = (k: string) => LABELS[k] ?? words(k);
const optionsFor = (a: ActionRequest, k: string) =>
  k === 'status'
    ? a.actionType.includes('goal')
      ? v.GOAL_STATUSES
      : v.TASK_STATUSES
    : k === 'category' && a.actionType !== 'save_memory'
      ? undefined
      : OPTIONS[k];

function Value({ k, value, tz }: { k: string; value: unknown; tz: string }) {
  if (value === null || value === '' || value === undefined) return <span className="text-muted">None</span>;
  if (DATES.includes(k)) return <>{when(String(value), tz)}</>;
  if (Array.isArray(value))
    return (
      <ul className="list-disc pl-4">
        {value.map((x, i) => (
          <li key={i}>{typeof x === 'object' && x ? `${x.title}${x.dueDate ? ` (${when(x.dueDate, tz)})` : ''}` : String(x)}</li>
        ))}
      </ul>
    );
  return (
    <span className="break-words whitespace-pre-wrap">
      {['priority', 'status', 'recurrence', 'kind'].includes(k) ? words(String(value)) : String(value)}
    </span>
  );
}
const DONE: Record<string, [typeof Check, string]> = {
  completed: [CircleCheck, 'Done'],
  rejected: [CircleX, 'Rejected'],
  cancelled: [CircleX, 'Cancelled'],
  expired: [CircleX, 'Expired'],
  failed: [AlertTriangle, 'Failed'],
  executing: [Check, 'Running'],
  approved: [Check, 'Approved'],
};

/** The consent step: shows exactly what will happen, and nothing happens until Approve. */
export function ActionCard({ action: initial }: { action: ActionRequest }) {
  const tz = useZone();
  const qc = useQueryClient();
  const [own, setAction] = useState<ActionRequest | null>(null);
  // Prefer whichever copy is newer: the one returned here, or a refreshed list.
  const action = own && own.updatedAt >= initial.updatedAt ? own : initial;
  const [draft, setDraft] = useState<Record<string, any> | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const pending = action.status === 'pending_approval' && Date.parse(action.expiresAt) > Date.now();
  const rows = Object.entries(action.actionPayload).filter(([k]) => k !== 'id');

  async function run(kind: 'approve' | 'reject') {
    setBusy(kind);
    setError('');
    try {
      setAction(
        kind === 'approve'
          ? await api.actions.approve(action._id, action.payloadHash, draft ?? undefined)
          : await api.actions.reject(action._id),
      );
      setDraft(null);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy('');
      void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'conversation' && q.queryKey[0] !== 'capabilities' });
    }
  }
  if (!pending) {
    const [Icon, text] = DONE[action.status] ?? [CircleX, 'Expired'];
    return (
      <div className="flex items-start gap-2.5 rounded-xl border px-3.5 py-3">
        <Icon
          size={18}
          aria-hidden
          className={`mt-0.5 shrink-0 ${action.status === 'completed' ? 'text-accent' : action.status === 'failed' ? 'text-danger' : 'text-muted'}`}
        />
        <div className="min-w-0">
          <p className="font-medium">
            {text}: {action.label.toLowerCase()}
          </p>
          <p className="text-sm break-words text-muted">{action.result?.message ?? action.result?.error ?? action.summary}</p>
        </div>
      </div>
    );
  }
  const Icon = action.destructive ? Trash2 : action.external ? Send : Hand;
  return (
    <section aria-label={`Approval needed: ${action.label}`} className="overflow-hidden rounded-xl border border-ask-line bg-surface">
      <header className="flex items-center gap-2 bg-ask-soft px-4 py-2.5 text-ask">
        <Icon size={17} aria-hidden />
        <h3 className="font-semibold">{action.label}</h3>
        <span className="ml-auto text-sm">Needs your approval</span>
      </header>
      <div className="space-y-3 p-4">
        {action.destructive && (
          <p>
            This permanently deletes <strong>{action.summary}</strong>.
          </p>
        )}
        {action.external && <p className="text-sm text-muted">This leaves the app and cannot be undone.</p>}
        {!rows.length && !action.destructive && <p className="font-medium">{action.summary}</p>}
        {action.before && !action.destructive && rows.length > 0 && (
          <p className="text-sm text-muted">Changing “{String(action.before.title)}”</p>
        )}
        {draft ? (
          <div className="space-y-3">
            {rows.map(([k, val]) => {
              const set = (x: unknown) => setDraft({ ...draft, [k]: x });
              const opts = optionsFor(action, k);
              if (k === 'tasks' && Array.isArray(val))
                return (
                  <fieldset key={k} className="space-y-2">
                    <legend className="mb-1 text-sm font-medium">Tasks</legend>
                    {(draft.tasks as any[]).map((t, i) => (
                      <div key={i} className="flex gap-2">
                        <input
                          aria-label={`Task ${i + 1}`}
                          className="control"
                          value={t.title}
                          onChange={(e) => set(draft.tasks.map((x: any, j: number) => (j === i ? { ...x, title: e.target.value } : x)))}
                        />
                        <Button
                          variant="ghost"
                          aria-label={`Remove task ${i + 1}`}
                          disabled={draft.tasks.length === 1}
                          onClick={() => set(draft.tasks.filter((_: unknown, j: number) => j !== i))}
                          icon={X}
                        />
                      </div>
                    ))}
                  </fieldset>
                );
              if (typeof val === 'object' && val !== null) return null;
              return (
                <Field key={k} label={label(k)}>
                  {(a) =>
                    DATES.includes(k) ? (
                      <input
                        type="datetime-local"
                        className="control"
                        {...a}
                        defaultValue={toInput(draft[k], tz)}
                        onChange={(e) => set(e.target.value || null)}
                      />
                    ) : opts ? (
                      <select className="control" {...a} value={draft[k]} onChange={(e) => set(e.target.value)}>
                        {opts.map((o) => (
                          <option key={o} value={o}>
                            {words(o)}
                          </option>
                        ))}
                      </select>
                    ) : LONG.includes(k) ? (
                      <textarea rows={5} className="control" {...a} value={draft[k] ?? ''} onChange={(e) => set(e.target.value)} />
                    ) : (
                      <input
                        className="control"
                        type={typeof val === 'number' ? 'number' : 'text'}
                        {...a}
                        value={draft[k] ?? ''}
                        onChange={(e) => set(typeof val === 'number' ? Number(e.target.value) : e.target.value)}
                      />
                    )
                  }
                </Field>
              );
            })}
          </div>
        ) : (
          rows.length > 0 && (
            <dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-1.5">
              {rows.map(([k, val]) => (
                <div key={k} className="contents">
                  <dt className="text-muted">{label(k)}</dt>
                  <dd className="min-w-0">
                    {action.before && k in action.before && action.before[k] !== null && action.before[k] !== '' && !Array.isArray(val) && (
                      <span className="mr-2 text-muted line-through">
                        <Value k={k} value={action.before[k]} tz={tz} />
                      </span>
                    )}
                    <Value k={k} value={val} tz={tz} />
                  </dd>
                </div>
              ))}
            </dl>
          )
        )}
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button
            variant={action.destructive ? 'danger' : 'primary'}
            icon={Check}
            busy={busy === 'approve'}
            disabled={!!busy}
            onClick={() => void run('approve')}
          >
            {draft ? 'Approve changes' : 'Approve'}
          </Button>
          {!action.destructive && rows.length > 0 && (
            <Button icon={draft ? X : Pencil} disabled={!!busy} onClick={() => setDraft(draft ? null : { ...action.actionPayload })}>
              {draft ? 'Discard edits' : 'Edit'}
            </Button>
          )}
          <Button variant="ghost" icon={X} busy={busy === 'reject'} disabled={!!busy} onClick={() => void run('reject')}>
            Reject
          </Button>
          <span className="ml-auto text-sm text-muted">Expires {ago(action.expiresAt)}</span>
        </div>
      </div>
    </section>
  );
}
