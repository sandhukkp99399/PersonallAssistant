import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bookmark, Globe, Search as Icon, Sparkles } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { SearchResult } from '@pa/shared-types';
import { Markdown } from '../components/Markdown';
import { Async, Button, Empty, ErrorNote, Page, Tabs } from '../components/ui';
import { useAction, useCapabilities } from '../hooks/data';
import { api } from '../services/api';
import { useZone } from '../stores/session';
import { ago, at } from '../utils/format';

function Explain({ id }: { id: string }) {
  const [question, setQuestion] = useState('');
  const run = useMutation({ mutationFn: () => api.search.explain(id, question || undefined) });
  return (
    <section className="card mb-4 p-4">
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          run.mutate();
        }}
      >
        <input
          aria-label="Question about these results"
          className="control min-w-48 flex-1"
          placeholder="Ask about these results (optional)"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
        />
        <Button type="submit" icon={Sparkles} busy={run.isPending}>
          {question ? 'Ask' : 'Summarize'}
        </Button>
      </form>
      {run.error && (
        <div className="mt-3">
          <ErrorNote error={run.error} />
        </div>
      )}
      {run.data && (
        <div className="mt-4">
          <p className="mb-2 text-sm text-muted">AI-generated from the results below. Check the numbered sources.</p>
          <Markdown text={run.data.text} />
        </div>
      )}
    </section>
  );
}
function Result({ r, n }: { r: SearchResult; n: number }) {
  const tz = useZone();
  const save = useAction(
    () => api.notes.create({ title: r.title.slice(0, 200), url: r.url, content: r.snippet, kind: 'resource' }),
    ['notes'],
    'Saved to Files, under Notes and links',
  );
  return (
    <li className="flex gap-3 p-4">
      <span className="text-muted tabular-nums">{n}</span>
      <div className="min-w-0 flex-1">
        <a href={r.url} target="_blank" rel="noopener noreferrer" className="font-medium break-words text-accent hover:underline">
          {r.title}
        </a>
        <p className="truncate text-sm text-muted">
          {r.source}
          {r.publishedAt && `, ${at(r.publishedAt, tz).toFormat('d LLL yyyy')}`}
        </p>
        <p className="mt-1 break-words">{r.snippet}</p>
      </div>
      <Button small icon={Bookmark} busy={save.isPending} disabled={save.isSuccess} onClick={() => save.mutate(undefined)}>
        {save.isSuccess ? 'Saved' : 'Save'}
      </Button>
    </li>
  );
}
export function Search() {
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const category = params.get('category') === 'news' ? 'news' : 'web';
  const page = Number(params.get('page')) || 1;
  const [text, setText] = useState(q);
  const caps = useCapabilities();
  const qc = useQueryClient();
  const results = useQuery({
    queryKey: ['search', q, category, page],
    enabled: !!q && !!caps?.search.available,
    staleTime: 300_000,
    queryFn: async () => {
      const r = await api.search.run({ q, category, page });
      void qc.invalidateQueries({ queryKey: ['search-history'] });
      return r;
    },
  });
  const history = useQuery({ queryKey: ['search-history'], queryFn: api.search.history });
  const clear = useAction(() => api.search.clearHistory(), ['search-history'], 'Search history cleared');
  const go = (next: { q?: string; category?: string; page?: number }) =>
    setParams({ q: next.q ?? q, category: next.category ?? category, ...(next.page && next.page > 1 && { page: String(next.page) }) });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (text.trim()) go({ q: text.trim() });
  };
  const recent = [...new Map((history.data?.items ?? []).map((h) => [h.query.toLowerCase(), h])).values()].slice(0, 10);
  return (
    <Page title="Search">
      {caps && !caps.search.available ? (
        <div className="card">
          <Empty icon={Globe} title="Web search isn’t connected">
            Add a Tavily or Brave Search key to the server’s configuration. Results always come from a real provider, so there is nothing to
            show until then.
          </Empty>
        </div>
      ) : (
        <>
          <form onSubmit={submit} className="mb-3 flex gap-2">
            <input
              type="search"
              aria-label="Search the web"
              placeholder="Search the web"
              className="control flex-1"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <Button type="submit" variant="primary" icon={Icon} busy={results.isFetching}>
              Search
            </Button>
          </form>
          <div className="mb-4">
            <Tabs
              label="Result type"
              value={category}
              onChange={(c) => (q ? go({ category: c }) : setParams({ category: c }))}
              items={[
                ['web', 'Web'],
                ['news', 'News'],
              ]}
            />
          </div>
          {q ? (
            <Async
              query={results}
              rows={6}
              isEmpty={(d) => !d.results.length}
              empty={
                <div className="card">
                  <Empty icon={Icon} title="No results">
                    Try fewer or different words.
                  </Empty>
                </div>
              }
            >
              {(d) => (
                <>
                  {caps?.ai.available && <Explain key={d.id} id={d.id} />}
                  <ol className="card divide-y">
                    {d.results.map((r, i) => (
                      <Result key={r.url} r={r} n={i + 1} />
                    ))}
                  </ol>
                  <div className="mt-4 flex items-center gap-3">
                    <Button small disabled={page === 1} onClick={() => go({ page: page - 1 })}>
                      Previous
                    </Button>
                    <Button small disabled={!d.hasMore} onClick={() => go({ page: page + 1 })}>
                      Next
                    </Button>
                    <span className="text-sm text-muted">Results from {d.provider === 'tavily' ? 'Tavily' : 'Brave Search'}</span>
                  </div>
                </>
              )}
            </Async>
          ) : recent.length ? (
            <section className="card">
              <div className="flex items-center justify-between py-2 pr-2 pl-4">
                <h2 className="font-semibold">Recent searches</h2>
                <Button small variant="ghost" onClick={() => clear.mutate(undefined)}>
                  Clear history
                </Button>
              </div>
              <ul className="divide-y border-t">
                {recent.map((h) => (
                  <li key={h._id}>
                    <button
                      type="button"
                      className="flex w-full justify-between gap-4 px-4 py-2.5 text-left hover:bg-sunken"
                      onClick={() => {
                        setText(h.query);
                        go({ q: h.query, category: h.category });
                      }}
                    >
                      <span className="truncate">{h.query}</span>
                      <span className="shrink-0 text-sm text-muted">{ago(h.createdAt)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ) : (
            <div className="card">
              <Empty icon={Icon} title="Search the web">
                Find courses, opportunities or answers, then save what’s useful.
              </Empty>
            </div>
          )}
        </>
      )}
    </Page>
  );
}
