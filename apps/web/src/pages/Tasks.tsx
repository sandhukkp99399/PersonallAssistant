import { Bell, BellRing, Check, CheckSquare, Clock, Flag, Pencil, Plus, Repeat, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { Reminder, Task } from '@pa/shared-types';
import * as v from '@pa/shared-validation';
import { type FieldDef, RecordForm } from '../components/RecordForm';
import { Async, Button, Confirm, Empty, IconButton, Page, Tabs } from '../components/ui';
import { useAction, useDebounced, useList } from '../hooks/data';
import { api } from '../services/api';
import { useZone } from '../stores/session';
import { when, words } from '../utils/format';

export const opts = (list: readonly string[]) => list.map((x) => [x, words(x)] as const);
const TASK_FIELDS: FieldDef[] = [
  { name: 'title', label: 'Title' },
  { name: 'description', label: 'Description', type: 'textarea' },
  { name: 'dueDate', label: 'Due', type: 'datetime' },
  { name: 'priority', label: 'Priority', type: 'select', options: opts(v.PRIORITIES) },
  { name: 'status', label: 'Status', type: 'select', options: opts(v.TASK_STATUSES) },
  { name: 'category', label: 'Category' },
];
const REMINDER_FIELDS: FieldDef[] = [
  { name: 'title', label: 'Title' },
  { name: 'scheduledAt', label: 'Remind me at', type: 'datetime' },
  {
    name: 'recurrence',
    label: 'Repeats',
    type: 'select',
    options: [
      ['none', 'Does not repeat'],
      ['daily', 'Every day'],
      ['weekdays', 'Weekdays'],
      ['weekly', 'Every week'],
      ['monthly', 'Every month'],
    ],
  },
  { name: 'description', label: 'Note', type: 'textarea' },
];
const TONE = { urgent: 'text-danger', high: 'text-ask', medium: 'text-muted', low: 'text-muted' };

export function TaskRow({ task }: { task: Task }) {
  const tz = useZone();
  const [mode, setMode] = useState<'' | 'edit' | 'delete'>('');
  const update = useAction((b: object) => api.tasks.update(task._id, b), ['tasks', 'goals']);
  const remove = useAction(() => api.tasks.remove(task._id), ['tasks'], 'Task deleted');
  const done = task.status === 'completed';
  const late = !done && task.status !== 'archived' && task.dueDate && Date.parse(task.dueDate) < Date.now();
  return (
    <li className="flex items-start gap-2 py-2 pr-2 pl-3">
      <button
        type="button"
        role="checkbox"
        aria-checked={done}
        aria-label={`Complete ${task.title}`}
        disabled={update.isPending}
        onClick={() => update.mutate({ status: done ? 'pending' : 'completed' })}
        className="flex size-10 shrink-0 items-center justify-center"
      >
        <span
          className={`flex size-5 items-center justify-center rounded-md border-2 ${done ? 'border-accent bg-accent text-on-accent' : 'border-muted'}`}
        >
          {done && <Check size={14} strokeWidth={3} />}
        </span>
      </button>
      <div className="min-w-0 flex-1 py-2">
        <p className={`break-words ${done ? 'text-muted line-through' : ''}`}>{task.title}</p>
        {task.description && <p className="line-clamp-2 text-sm text-muted">{task.description}</p>}
        <p className="flex flex-wrap items-center gap-x-3 text-sm text-muted">
          {task.dueDate && (
            <span className={`inline-flex items-center gap-1 ${late ? 'text-danger' : ''}`}>
              <Clock size={13} aria-hidden />
              {late && 'Overdue: '}
              {when(task.dueDate, tz)}
            </span>
          )}
          {task.priority !== 'medium' && (
            <span className={`inline-flex items-center gap-1 ${TONE[task.priority]}`}>
              <Flag size={13} aria-hidden />
              {words(task.priority)}
            </span>
          )}
          {task.status === 'in_progress' && <span>In progress</span>}
          {task.category && <span>{task.category}</span>}
        </p>
      </div>
      <IconButton label={`Edit ${task.title}`} icon={Pencil} onClick={() => setMode('edit')} />
      <IconButton label={`Delete ${task.title}`} icon={Trash2} onClick={() => setMode('delete')} />
      {mode === 'edit' && (
        <RecordForm
          title="Edit task"
          fields={TASK_FIELDS}
          schema={v.taskUpdate}
          initial={task}
          submit={(b) => update.mutateAsync(b)}
          onClose={() => setMode('')}
        />
      )}
      {mode === 'delete' && (
        <Confirm
          title="Delete this task?"
          body={`“${task.title}” will be permanently deleted.`}
          action="Delete task"
          onConfirm={() => remove.mutate(undefined)}
          onClose={() => setMode('')}
        />
      )}
    </li>
  );
}
function TaskList({ onNew }: { onNew: () => void }) {
  const [status, setStatus] = useState<'open' | 'completed' | 'archived'>('open');
  const [priority, setPriority] = useState('');
  const [q, setQ] = useState('');
  const query = useList('tasks', { status, priority: priority || undefined, q: useDebounced(q) });
  return (
    <>
      <div className="mb-3 flex flex-wrap gap-2">
        <Tabs
          label="Task status"
          value={status}
          onChange={setStatus}
          items={[
            ['open', 'Open'],
            ['completed', 'Completed'],
            ['archived', 'Archived'],
          ]}
        />
        <select aria-label="Priority" className="control w-auto!" value={priority} onChange={(e) => setPriority(e.target.value)}>
          <option value="">Any priority</option>
          {opts(v.PRIORITIES).map(([k, t]) => (
            <option key={k} value={k}>
              {t}
            </option>
          ))}
        </select>
        <input
          type="search"
          aria-label="Search tasks"
          placeholder="Search tasks"
          className="control min-w-40 flex-1"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>
      <Async
        query={query}
        isEmpty={(d) => !d.items.length}
        empty={
          <div className="card">
            {q || priority || status !== 'open' ? (
              <Empty icon={CheckSquare} title="No matching tasks">
                Try a different filter.
              </Empty>
            ) : (
              <Empty
                icon={CheckSquare}
                title="No open tasks"
                action={
                  <Button icon={Plus} onClick={onNew}>
                    Add a task
                  </Button>
                }
              >
                Add one here, or ask the assistant to prepare it.
              </Empty>
            )}
          </div>
        }
      >
        {(d) => (
          <>
            <ul className="card divide-y">
              {d.items.map((t) => (
                <TaskRow key={t._id} task={t} />
              ))}
            </ul>
            {d.total > d.items.length && (
              <p className="mt-3 text-sm text-muted">
                Showing the first {d.items.length} of {d.total}. Search or filter to find the rest.
              </p>
            )}
          </>
        )}
      </Async>
    </>
  );
}
function ReminderRow({ r }: { r: Reminder }) {
  const tz = useZone();
  const [mode, setMode] = useState<'' | 'edit' | 'delete'>('');
  const act = useAction((f: () => Promise<unknown>) => f(), ['reminders']);
  const fired = r.notificationStatus === 'fired';
  const Icon = fired ? BellRing : Bell;
  return (
    <li className="flex flex-wrap items-center gap-2 px-4 py-3">
      <Icon size={18} className={fired ? 'text-ask' : 'text-muted'} aria-hidden />
      <div className="min-w-40 flex-1">
        <p className={r.notificationStatus === 'completed' ? 'text-muted line-through' : ''}>{r.title}</p>
        <p className="flex flex-wrap gap-x-3 text-sm text-muted">
          <span>{fired ? `Went off ${when(r.lastFiredAt!, tz)}` : r.nextRunAt ? when(r.nextRunAt, tz) : 'Completed'}</span>
          {r.recurrence !== 'none' && (
            <span className="inline-flex items-center gap-1">
              <Repeat size={13} aria-hidden />
              {words(r.recurrence)}
            </span>
          )}
          {r.deliveryStatus === 'muted' && <span>Not delivered: reminder notifications are off</span>}
          {r.deliveryStatus === 'failed' && <span className="text-danger">Email could not be delivered</span>}
        </p>
      </div>
      {fired && (
        <Button small onClick={() => act.mutate(() => api.reminders.snooze(r._id, 10))}>
          Snooze 10 min
        </Button>
      )}
      {fired && (
        <Button small onClick={() => act.mutate(() => api.reminders.snooze(r._id, 60))}>
          1 hour
        </Button>
      )}
      {r.notificationStatus !== 'completed' && (
        <IconButton label={`Complete ${r.title}`} icon={Check} onClick={() => act.mutate(() => api.reminders.complete(r._id))} />
      )}
      <IconButton label={`Edit ${r.title}`} icon={Pencil} onClick={() => setMode('edit')} />
      <IconButton label={`Delete ${r.title}`} icon={Trash2} onClick={() => setMode('delete')} />
      {mode === 'edit' && (
        <RecordForm
          title="Edit reminder"
          fields={REMINDER_FIELDS}
          schema={v.reminderUpdate}
          initial={r}
          submit={(b) => act.mutateAsync(() => api.reminders.update(r._id, b))}
          onClose={() => setMode('')}
        />
      )}
      {mode === 'delete' && (
        <Confirm
          title="Delete this reminder?"
          body={`“${r.title}” will be permanently deleted.`}
          action="Delete reminder"
          onConfirm={() => act.mutate(() => api.reminders.remove(r._id))}
          onClose={() => setMode('')}
        />
      )}
    </li>
  );
}
export function Tasks() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'reminders' ? 'reminders' : 'tasks';
  const [adding, setAdding] = useState(false);
  const reminders = useList('reminders', {});
  const create = useAction(
    (b: object) => (tab === 'tasks' ? api.tasks.create(b) : api.reminders.create(b)) as Promise<unknown>,
    ['tasks', 'reminders'],
    tab === 'tasks' ? 'Task added' : 'Reminder set',
  );
  const isTasks = tab === 'tasks';
  return (
    <Page
      title="Tasks"
      actions={
        <>
          <Tabs
            label="Section"
            value={tab}
            onChange={(t) => setParams(t === 'tasks' ? {} : { tab: t })}
            items={[
              ['tasks', 'Tasks'],
              ['reminders', 'Reminders'],
            ]}
          />
          <Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>
            {isTasks ? 'Add task' : 'Add reminder'}
          </Button>
        </>
      }
    >
      {isTasks ? (
        <TaskList onNew={() => setAdding(true)} />
      ) : (
        <Async
          query={reminders}
          isEmpty={(d) => !d.items.length}
          empty={
            <div className="card">
              <Empty icon={Bell} title="No reminders">
                Reminders go off even when this page is closed. You’ll see them here and, if set up, by email.
              </Empty>
            </div>
          }
        >
          {(d) => (
            <ul className="card divide-y">
              {[...d.items]
                .sort(
                  (a, b) =>
                    ['fired', 'scheduled', 'completed'].indexOf(a.notificationStatus) -
                    ['fired', 'scheduled', 'completed'].indexOf(b.notificationStatus),
                )
                .map((r) => (
                  <ReminderRow key={r._id} r={r} />
                ))}
            </ul>
          )}
        </Async>
      )}
      {adding &&
        (isTasks ? (
          <RecordForm
            title="Add task"
            save="Add task"
            fields={TASK_FIELDS.filter((f) => f.name !== 'status')}
            schema={v.taskCreate}
            initial={{ priority: 'medium' }}
            submit={(b) => create.mutateAsync(b)}
            onClose={() => setAdding(false)}
          />
        ) : (
          <RecordForm
            title="Add reminder"
            save="Set reminder"
            fields={REMINDER_FIELDS}
            schema={v.reminderCreate}
            initial={{ recurrence: 'none' }}
            submit={(b) => create.mutateAsync(b)}
            onClose={() => setAdding(false)}
          />
        ))}
    </Page>
  );
}
