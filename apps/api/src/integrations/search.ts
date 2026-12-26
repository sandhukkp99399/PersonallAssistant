import type { SearchResult } from '@pa/shared-types';
import { env } from '../config/env';
import { AppError, providerError } from '../utils/errors';
import { errInfo, log } from '../utils/logger';

export interface SearchProvider {
  name: string;
  search(q: string, category: 'web' | 'news', page: number): Promise<{ results: SearchResult[]; hasMore: boolean }>;
}
const PAGE = 10;

const strip = (s: unknown) =>
  String(s ?? '')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .trim();
/** Keeps only results with a real http(s) address from the provider. Nothing is filled in. */
function normalize(rows: { title?: unknown; url?: unknown; snippet?: unknown; date?: unknown }[]): SearchResult[] {
  return rows.flatMap((r) => {
    const url = String(r.url ?? '');
    if (!/^https?:\/\//i.test(url) || !URL.canParse(url)) return [];
    const at = r.date ? new Date(String(r.date)) : null;
    const source = new URL(url).hostname.replace(/^www\./, '');
    return [
      {
        title: strip(r.title) || source,
        url,
        source,
        snippet: strip(r.snippet).slice(0, 600),
        publishedAt: at && !Number.isNaN(+at) ? at.toISOString() : null,
      },
    ];
  });
}
async function call(name: string, url: string, init: RequestInit): Promise<any> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
  } catch (e) {
    log.error('search_provider_error', { provider: name, ...errInfo(e) });
    throw new AppError(503, 'provider_unreachable', 'Could not reach the search provider. Try again shortly.');
  }
  if (res.ok) return res.json();
  log.error('search_provider_error', { provider: name, status: res.status });
  if (res.status === 429 || res.status === 432)
    throw new AppError(503, 'provider_busy', 'The search provider’s usage limit has been reached. Try again later.');
  if (res.status === 401 || res.status === 403) throw providerError('The search provider rejected this server’s credentials.');
  throw providerError('The search provider returned an error. Try again shortly.');
}

const tavily = (key: string): SearchProvider => ({
  name: 'tavily',
  async search(query, category, page) {
    // Tavily has no paging (20 results at most), so pages are cut from one larger request.
    const body = await call('tavily', 'https://api.tavily.com/search', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, topic: category === 'news' ? 'news' : 'general', max_results: page > 1 ? 20 : PAGE }),
    });
    const all = normalize(
      (body.results ?? []).map((r: any) => ({ title: r.title, url: r.url, snippet: r.content, date: r.published_date })),
    );
    const results = all.slice((page - 1) * PAGE, page * PAGE);
    return { results, hasMore: page === 1 && results.length === PAGE };
  },
});
const brave = (key: string): SearchProvider => ({
  name: 'brave',
  async search(q, category, page) {
    const params = new URLSearchParams({ q, count: String(PAGE), offset: String(page - 1) });
    const body = await call('brave', `https://api.search.brave.com/res/v1/${category}/search?${params}`, {
      headers: { 'X-Subscription-Token': key, Accept: 'application/json' },
    });
    const rows = category === 'news' ? body.results : body.web?.results;
    const results = normalize((rows ?? []).map((r: any) => ({ title: r.title, url: r.url, snippet: r.description, date: r.page_age })));
    return { results, hasMore: page < 5 && (body.query?.more_results_available ?? results.length === PAGE) };
  },
});

export const search: { provider: SearchProvider | null } = {
  provider: env.WEB_SEARCH_PROVIDER ? { tavily, brave }[env.WEB_SEARCH_PROVIDER](env.WEB_SEARCH_API_KEY!) : null,
};
