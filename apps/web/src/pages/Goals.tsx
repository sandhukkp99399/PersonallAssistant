import { Pencil, Plus, Target, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { Goal } from '@pa/shared-types';
import * as v from '@pa/shared-validation';
import { z } from 'zod';
import { type FieldDef, RecordForm } from '../components/RecordForm';
import { Async, Button, Confirm, Empty, IconButton, Meter, Page, Tabs } from '../components/ui';
import { useAction, useList } from '../hooks/data';
import { api } from '../services/api';
import { useZone } from '../stores/session';
import { when, words } from '../utils/format';
import { opts } from './Tasks';

const FIELDS: FieldDef[] = [
  { name: 'title', label: 'Goal' },
  { name: 'description', label: 'Why it matters', type: 'textarea' },
  { name: 'targetDate', label: 'Target date', type: 'datetime' },
  { name: 'steps', label: 'Milestones', type: 'textarea', rows: 4, hint: 'One per line. Progress follows the milestones you tick off.' },
  { name: 'status', label: 'Status', type: 'select', options: opts(v.GOAL_STATUSES) },
];
const schema = v.goalCreate
  .omit({ milestones: true, progress: true })
  .extend({ steps: z.string().refine((s) => s.split('\n').filter((l) => l.trim()).length <= 30, 'Use at most 30 milestones') });
const toBody = ({ steps, ...b }: Record<string, any>, old: Goal['milestones'] = []) => ({
  ...b,
  milestones: String(steps)
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((title) => ({ title, done: old.find((m) => m.title === title)?.done ?? false })),
});

function GoalCard({ g }: { g: Goal }) {
  const tz = useZone();
  const [mode, setMode] = useState<'' | 'edit' | 'delete'>('');
  const update = useAction((b: object) => api.goals.update(g._id, b), ['goals']);
  const remove = useAction(() => api.goals.remove(g._id), ['goals', 'tasks'], 'Goal deleted');
  return (
    <li className="card p-4">
      <div className="flex items-start gap-1">
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold break-words">{g.title}</h2>
          <p className="text-sm text-muted">
            {g.status !== 'active' && `${words(g.status)}. `}
            {g.targetDate ? `Target: ${when(g.targetDate, tz)}` : 'No target date'}
          </p>
        </div>
        <IconButton label={`Edit ${g.title}`} icon={Pencil} onClick={() => setMode('edit')} />
        <IconButton label={`Delete ${g.title}`} icon={Trash2} onClick={() => setMode('delete')} />
      </div>
      {g.description && <p className="mt-2 text-muted">{g.description}</p>}
      <div className="mt-3">
        <div className="flex justify-between text-sm text-muted">
          <span>Progress</span>
          <span className="tabular-nums">{g.progress}%</span>
        </div>
        <Meter value={g.progress} label={g.title} />
      </div>
      {g.milestones.length ? (
        <ul className="mt-3 space-y-1">
          {g.milestones.map((m, i) => (
            <li key={i}>
              <label className="flex min-h-9 items-center gap-2.5">
                <input
                  type="checkbox"
                  className="size-4.5 accent-(--accent)"
                  checked={m.done}
                  disabled={update.isPending}
                  onChange={() => update.mutate({ milestones: g.milestones.map((x, j) => (j === i ? { ...x, done: !x.done } : x)) })}
                />
                <span className={m.done ? 'text-muted line-through' : ''}>{m.title}</span>
              </label>
            </li>
          ))}
        </ul>
      ) : (
        <input
          type="range"
          min={0}
          max={100}
          step={5}
          aria-label={`Set progress for ${g.title}`}
          defaultValue={g.progress}
          key={g.progress}
          onPointerUp={(e) => update.mutate({ progress: Number(e.currentTarget.value) })}
          onKeyUp={(e) => update.mutate({ progress: Number(e.currentTarget.value) })}
          className="mt-3 w-full accent-(--accent)"
        />
      )}
      {mode === 'edit' && (
        <RecordForm
          title="Edit goal"
          fields={FIELDS}
          schema={schema}
          initial={{ ...g, steps: g.milestones.map((m) => m.title).join('\n') }}
          submit={(b) => update.mutateAsync(toBody(b, g.milestones))}
          onClose={() => setMode('')}
        />
      )}
      {mode === 'delete' && (
        <Confirm
          title="Delete this goal?"
          body={`“${g.title}” will be permanently deleted. Its tasks are kept.`}
          action="Delete goal"
          onConfirm={() => remove.mutate(undefined)}
          onClose={() => setMode('')}
        />
      )}
    </li>
  );
}
export function Goals() {
  const [status, setStatus] = useState<'active' | 'paused' | 'completed' | 'all'>('active');
  const [adding, setAdding] = useState(false);
  const query = useList('goals', { status: status === 'all' ? undefined : status });
  const create = useAction((b: object) => api.goals.create(b), ['goals'], 'Goal added');
  return (
    <Page
      title="Goals"
      actions={
        <>
          <Tabs
            label="Goal status"
            value={status}
            onChange={setStatus}
            items={[
              ['active', 'Active'],
              ['paused', 'Paused'],
              ['completed', 'Completed'],
              ['all', 'All'],
            ]}
          />
          <Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>
            Add goal
          </Button>
        </>
      }
    >
      <Async
        query={query}
        isEmpty={(d) => !d.items.length}
        empty={
          <div className="card">
            <Empty icon={Target} title="No goals here">
              Add a goal with milestones, or ask the assistant to break one into tasks.
            </Empty>
          </div>
        }
      >
        {(d) => (
          <ul className="grid items-start gap-4 md:grid-cols-2">
            {d.items.map((g) => (
              <GoalCard key={g._id} g={g} />
            ))}
          </ul>
        )}
      </Async>
      {adding && (
        <RecordForm
          title="Add goal"
          save="Add goal"
          fields={FIELDS}
          schema={schema}
          initial={{ status: 'active' }}
          submit={(b) => create.mutateAsync(toBody(b))}
          onClose={() => setAdding(false)}
        />
      )}
    </Page>
  );
}
