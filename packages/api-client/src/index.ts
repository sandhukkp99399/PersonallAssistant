import type * as T from '@pa/shared-types';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public fields: Record<string, string> = {},
  ) {
    super(message);
  }
}

export interface ClientOptions {
  baseUrl?: string;
  /** Native apps pass a secure store. Browsers leave it out and use the httpOnly cookie. */
  refreshStore?: { get(): Promise<string | null>; set(token: string | null): Promise<void> };
  onSignedOut?: () => void;
}

type Query = Record<string, string | number | boolean | undefined>;

export function createClient(opts: ClientOptions = {}) {
  const base = `${opts.baseUrl ?? ''}/api/v1`;
  const native = opts.refreshStore;
  let accessToken: string | null = null;
  let refreshing: Promise<T.AuthResult | null> | null = null;

  const headers = (extra: Record<string, string> = {}) => ({
    'X-Client-Type': native ? 'mobile' : 'web',
    ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    ...extra,
  });

  async function toError(res: Response) {
    const body = (await res.json().catch(() => null)) as T.ApiErrorBody | null;
    return new ApiError(
      res.status,
      body?.error.code ?? 'http_error',
      body?.error.message ?? `Request failed (${res.status})`,
      body?.error.fields,
    );
  }

  async function accept(result: T.AuthResult) {
    accessToken = result.accessToken;
    if (native && result.refreshToken) await native.set(result.refreshToken);
    return result;
  }

  /** Concurrent callers share one refresh so the token is rotated once. Resolves null when signed out. */
  function refresh() {
    refreshing ??= (async () => {
      const stored = await native?.get();
      if (native && !stored) return null;
      const res = await fetch(`${base}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
        headers: headers({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(stored ? { refreshToken: stored } : {}),
      });
      if (res.status === 401) {
        accessToken = null;
        await native?.set(null);
        return null;
      }
      if (!res.ok) throw await toError(res);
      return accept((await res.json()) as T.AuthResult);
    })().finally(() => (refreshing = null));
    return refreshing;
  }

  async function send(method: string, path: string, body?: unknown, init: RequestInit = {}): Promise<Response> {
    const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
    const attempt = () =>
      fetch(base + path, {
        ...init,
        method,
        credentials: 'include',
        headers: headers(body !== undefined && !isForm ? { 'Content-Type': 'application/json' } : {}),
        body: body === undefined ? undefined : isForm ? (body as FormData) : JSON.stringify(body),
      });
    let res = await attempt();
    if (res.status === 401 && accessToken) {
      if (await refresh()) res = await attempt();
      else opts.onSignedOut?.();
    }
    if (!res.ok) throw await toError(res);
    return res;
  }

  async function json<R>(method: string, path: string, body?: unknown): Promise<R> {
    const res = await send(method, path, body);
    return res.status === 204 ? (undefined as R) : ((await res.json()) as R);
  }
  const qs = (q: Query = {}) => {
    const p = new URLSearchParams();
    for (const [k, val] of Object.entries(q)) if (val !== undefined && val !== '') p.set(k, String(val));
    return p.size ? `?${p}` : '';
  };
  const get = <R>(path: string, q?: Query) => json<R>('GET', path + qs(q));
  const post = <R>(path: string, body: unknown = {}) => json<R>('POST', path, body);

  const resource = <R>(path: string) => ({
    list: (q?: Query) => get<T.Page<R>>(path, q),
    get: (id: string) => get<R>(`${path}/${id}`),
    create: (body: unknown) => post<R>(path, body),
    update: (id: string, body: unknown) => json<R>('PATCH', `${path}/${id}`, body),
    remove: (id: string) => json<void>('DELETE', `${path}/${id}`),
  });

  return {
    auth: {
      register: (b: unknown) => post<T.AuthResult>('/auth/register', b).then(accept),
      login: (b: unknown) => post<T.AuthResult>('/auth/login', b).then(accept),
      refresh,
      async logout(all = false) {
        const token = await native?.get();
        await post(all ? '/auth/logout-all' : '/auth/logout', token ? { refreshToken: token } : {}).finally(() => (accessToken = null));
        await native?.set(null);
      },
      forgotPassword: (email: string) => post<{ message: string }>('/auth/forgot-password', { email }),
      resetPassword: (b: unknown) => post<{ message: string }>('/auth/reset-password', b),
      verifyEmail: (token: string) => post<{ message: string }>('/auth/verify-email', { token }),
      resendVerification: () => post<{ message: string }>('/auth/resend-verification'),
      changePassword: (b: unknown) => post<{ message: string }>('/auth/change-password', b),
      sessions: () => get<T.DeviceSession[]>('/auth/sessions'),
      revokeSession: (id: string) => json<void>('DELETE', `/auth/sessions/${id}`),
    },
    user: {
      me: () => get<T.User>('/users/me'),
      update: (b: unknown) => json<T.User>('PATCH', '/users/me', b),
      remove: (password: string) => json<void>('DELETE', '/users/me', { password }),
      export: () => send('GET', '/users/me/export').then((r) => r.blob()),
    },
    tasks: resource<T.Task>('/tasks'),
    reminders: {
      ...resource<T.Reminder>('/reminders'),
      snooze: (id: string, minutes: number) => post<T.Reminder>(`/reminders/${id}/snooze`, { minutes }),
      complete: (id: string) => post<T.Reminder>(`/reminders/${id}/complete`),
    },
    events: resource<T.CalendarEvent>('/calendar/events'),
    goals: resource<T.Goal>('/goals'),
    notes: resource<T.Note>('/notes'),
    memory: {
      ...resource<T.Memory>('/memory'),
      clear: () => json<{ deleted: number }>('DELETE', '/memory'),
      settings: () => get<T.Preferences['memory']>('/memory/settings'),
      updateSettings: (b: Partial<T.Preferences['memory']>) => json<T.Preferences['memory']>('PATCH', '/memory/settings', b),
    },
    files: {
      list: (q?: Query) => get<T.Page<T.FileMeta>>('/files', q),
      upload(file: File) {
        const form = new FormData();
        form.append('file', file);
        return json<T.FileMeta>('POST', '/files/upload', form);
      },
      content: (id: string) => send('GET', `/files/${id}/content`).then((r) => r.blob()),
      remove: (id: string) => json<void>('DELETE', `/files/${id}`),
    },
    conversations: {
      ...resource<T.Conversation>('/assistant/conversations'),
      messages: (id: string) => get<{ conversation: T.Conversation; messages: T.Message[] }>(`/assistant/conversations/${id}`),
    },
    /** Streams one assistant turn. Abort the signal to stop generation. */
    async chat(body: unknown, onEvent: (e: T.ChatEvent) => void, signal?: AbortSignal) {
      const res = await send('POST', '/assistant/chat', body, { signal });
      const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += value;
        let end: number;
        while ((end = buffer.indexOf('\n\n')) >= 0) {
          const line = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          if (line.startsWith('data: ')) onEvent(JSON.parse(line.slice(6)) as T.ChatEvent);
        }
      }
    },
    voice: {
      transcribe(audio: Blob, filename: string) {
        const form = new FormData();
        form.append('audio', audio, filename);
        return json<{ text: string }>('POST', '/voice/transcribe', form);
      },
      speak: (text: string, signal?: AbortSignal) => send('POST', '/voice/speak', { text }, { signal }).then((r) => r.blob()),
    },
    actions: {
      pending: () => get<T.ActionRequest[]>('/actions/pending'),
      history: (q?: Query) => get<T.Page<T.ActionRequest>>('/actions/history', q),
      approve: (id: string, payloadHash: string, payload?: Record<string, unknown>) =>
        post<T.ActionRequest>(`/actions/${id}/approve`, { payloadHash, payload }),
      reject: (id: string) => post<T.ActionRequest>(`/actions/${id}/reject`),
      cancel: (id: string) => post<T.ActionRequest>(`/actions/${id}/cancel`),
    },
    activity: (q?: Query) => get<T.Page<{ _id: string; type: string; summary: string; createdAt: string }>>('/activity', q),
    search: {
      run: (q: Query) => get<T.SearchResponse>('/search', q),
      history: () => get<T.Page<{ _id: string; query: string; category: string; createdAt: string }>>('/search/history'),
      clearHistory: () => json<void>('DELETE', '/search/history'),
      explain: (id: string, question?: string) => post<{ text: string }>(`/search/${id}/explain`, { question }),
    },
    notifications: {
      list: (q?: Query) => get<T.Page<T.AppNotification> & { unread: number }>('/notifications', q),
      read: (id: string) => post<void>(`/notifications/${id}/read`),
      readAll: () => post<void>('/notifications/read-all'),
    },
    dashboard: () => get<T.DashboardData>('/dashboard'),
    capabilities: () => get<T.Capabilities>('/capabilities'),
  };
}
export type ApiClient = ReturnType<typeof createClient>;
