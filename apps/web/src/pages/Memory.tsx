import { useQuery } from '@tanstack/react-query';
import { Brain, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { Memory as Item } from '@pa/shared-types';
import * as v from '@pa/shared-validation';
import { type FieldDef, RecordForm } from '../components/RecordForm';
import { Async, Button, Confirm, Empty, IconButton, Page, Switch } from '../components/ui';
import { useAction, useCapabilities, useList } from '../hooks/data';
import { api } from '../services/api';
import { ago } from '../utils/format';

const NAMES = { profile: 'About you', interest: 'Interests', goal: 'Goals', context: 'Ongoing context' } as const;
const FIELDS: FieldDef[] = [
  { name: 'content', label: 'What to remember', type: 'textarea' },
  { name: 'category', label: 'Category', type: 'select', options: Object.entries(NAMES) },
];

function Row({ m }: { m: Item }) {
  const [editing, edit] = useState(false);
  const update = useAction((b: object) => api.memory.update(m._id, b), ['memory'], 'Memory updated');
  const remove = useAction(() => api.memory.remove(m._id), ['memory'], 'Memory deleted');
  return (
    <li className="flex items-start gap-1 py-2 pr-2 pl-4">
      <div className="min-w-0 flex-1 py-1.5">
        <p className="break-words">{m.content}</p>
        <p className="text-sm text-muted">
          {m.source === 'user' ? 'Added by you' : 'Suggested by the assistant, approved by you'} {ago(m.createdAt)}
          {m.updatedAt !== m.createdAt && `, updated ${ago(m.updatedAt)}`}
        </p>
      </div>
      <IconButton label="Edit memory" icon={Pencil} onClick={() => edit(true)} />
      <IconButton label="Delete memory" icon={Trash2} disabled={remove.isPending} onClick={() => remove.mutate(undefined)} />
      {editing && (
        <RecordForm
          title="Edit memory"
          fields={FIELDS}
          schema={v.memoryUpdate}
          initial={m}
          submit={(b) => update.mutateAsync(b)}
          onClose={() => edit(false)}
        />
      )}
    </li>
  );
}
export function Memory() {
  const [adding, setAdding] = useState(false);
  const [clearing, setClearing] = useState(false);
  const caps = useCapabilities();
  const settings = useQuery({ queryKey: ['memory-settings'], queryFn: api.memory.settings });
  const list = useList('memory');
  const change = useAction((b: object) => api.memory.updateSettings(b), ['memory-settings']);
  const create = useAction((b: object) => api.memory.create(b), ['memory'], 'Memory saved');
  const clear = useAction(() => api.memory.clear(), ['memory'], 'All memories deleted');
  const on = settings.data?.enabled ?? false;
  return (
    <Page
      title="Memory"
      intro="What the assistant may use to personalize its replies. Conversations are stored separately and never become memories without your approval."
      actions={
        <Button variant="primary" icon={Plus} disabled={!on} onClick={() => setAdding(true)}>
          Add memory
        </Button>
      }
    >
      <Async query={settings} rows={2}>
        {(s) => (
          <div className="card mb-5 divide-y px-4">
            <Switch
              label="Use memory"
              hint="When off, saved memories are kept but never read, and nothing new is saved."
              checked={s.enabled}
              disabled={change.isPending}
              onChange={(enabled) => change.mutate({ enabled })}
            />
            <Switch
              label="Let the assistant suggest memories"
              hint="Each suggestion needs your approval before it is saved."
              checked={s.allowSuggestions}
              disabled={!s.enabled || change.isPending}
              onChange={(allowSuggestions) => change.mutate({ allowSuggestions })}
            />
          </div>
        )}
      </Async>
      <Async
        query={list}
        isEmpty={(d) => !d.items.length}
        empty={
          <div className="card">
            <Empty icon={Brain} title="Nothing saved">
              Add something worth remembering, such as how you like explanations or what you’re learning.
            </Empty>
          </div>
        }
      >
        {(d) => (
          <div className="space-y-5">
            {v.MEMORY_CATEGORIES.map((c) => {
              const items = d.items.filter((m) => m.category === c);
              return (
                items.length > 0 && (
                  <section key={c}>
                    <h2 className="mb-2 font-semibold">{NAMES[c]}</h2>
                    <ul className="card divide-y">
                      {items.map((m) => (
                        <Row key={m._id} m={m} />
                      ))}
                    </ul>
                  </section>
                )
              );
            })}
            <Button variant="danger" icon={Trash2} onClick={() => setClearing(true)}>
              Delete all memories
            </Button>
          </div>
        )}
      </Async>
      {caps && !caps.semanticMemory.available && (
        <p className="mt-5 text-sm text-muted">
          Memories are matched by keywords and recency. Matching by meaning needs an embeddings provider on the server.
        </p>
      )}
      {adding && (
        <RecordForm
          title="Add memory"
          fields={FIELDS}
          schema={v.memoryCreate}
          initial={{ category: 'profile' }}
          submit={(b) => create.mutateAsync(b)}
          onClose={() => setAdding(false)}
        />
      )}
      {clearing && (
        <Confirm
          title="Delete all memories?"
          body="Every saved memory will be permanently deleted. Your conversations are not affected."
          action="Delete all"
          onConfirm={() => clear.mutate(undefined)}
          onClose={() => setClearing(false)}
        />
      )}
    </Page>
  );
}
