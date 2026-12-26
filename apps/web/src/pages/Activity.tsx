import { useQuery } from '@tanstack/react-query';
import { History } from 'lucide-react';
import { useState } from 'react';
import { Async, Button, Empty, Page, Tabs } from '../components/ui';
import { ActionCard } from '../features/ActionCard';
import { api } from '../services/api';
import { ago } from '../utils/format';

export function Activity() {
  const [tab, setTab] = useState<'actions' | 'log'>('actions');
  const [page, setPage] = useState(1);
  const pending = useQuery({ queryKey: ['actions', 'pending'], queryFn: api.actions.pending });
  const history = useQuery({
    queryKey: ['actions', 'history', page],
    queryFn: () => api.actions.history({ page, limit: 20 }),
    placeholderData: (p) => p,
  });
  const log = useQuery({ queryKey: ['activity', page], queryFn: () => api.activity({ page, limit: 20 }), placeholderData: (p) => p });
  const pager = (total: number) =>
    total > 20 && (
      <div className="mt-4 flex items-center gap-3">
        <Button small disabled={page === 1} onClick={() => setPage(page - 1)}>
          Newer
        </Button>
        <span className="text-sm text-muted">
          Page {page} of {Math.ceil(total / 20)}
        </span>
        <Button small disabled={page * 20 >= total} onClick={() => setPage(page + 1)}>
          Older
        </Button>
      </div>
    );
  return (
    <Page
      title="Activity"
      intro="Everything the assistant proposed, what you decided, and what happened."
      actions={
        <Tabs
          label="Section"
          value={tab}
          onChange={(t) => {
            setTab(t);
            setPage(1);
          }}
          items={[
            ['actions', 'Assistant actions'],
            ['log', 'Account log'],
          ]}
        />
      }
    >
      {tab === 'actions' ? (
        <>
          {!!pending.data?.length && (
            <section className="mb-6">
              <h2 className="mb-2 font-semibold">Waiting for you</h2>
              <div className="space-y-3">
                {pending.data.map((a) => (
                  <ActionCard key={a._id} action={a} />
                ))}
              </div>
            </section>
          )}
          <h2 className="mb-2 font-semibold">History</h2>
          <Async
            query={history}
            isEmpty={(d) => !d.items.some((a) => a.status !== 'pending_approval')}
            empty={
              <div className="card">
                <Empty icon={History} title="No actions yet">
                  When the assistant prepares something for you, the outcome is recorded here.
                </Empty>
              </div>
            }
          >
            {(d) => (
              <>
                <div className="space-y-2">
                  {d.items
                    .filter((a) => a.status !== 'pending_approval')
                    .map((a) => (
                      <ActionCard key={a._id} action={a} />
                    ))}
                </div>
                {pager(d.total)}
              </>
            )}
          </Async>
        </>
      ) : (
        <Async
          query={log}
          isEmpty={(d) => !d.items.length}
          empty={
            <div className="card">
              <Empty icon={History} title="No activity yet" />
            </div>
          }
        >
          {(d) => (
            <>
              <ul className="card divide-y">
                {d.items.map((x) => (
                  <li key={x._id} className="flex justify-between gap-4 px-4 py-2.5">
                    <span className="min-w-0 break-words">{x.summary}</span>
                    <span className="shrink-0 text-sm text-muted">{ago(x.createdAt)}</span>
                  </li>
                ))}
              </ul>
              {pager(d.total)}
            </>
          )}
        </Async>
      )}
    </Page>
  );
}
