/** Structured logs. Pass identifiers and codes only: never message text, file content or tokens. */
const write = (level: 'info' | 'warn' | 'error', event: string, data: Record<string, unknown> = {}) => {
  if (process.env.NODE_ENV === 'test' && level === 'info') return;
  console[level](JSON.stringify({ t: new Date().toISOString(), level, event, ...data }));
};
export const log = {
  info: (e: string, d?: Record<string, unknown>) => write('info', e, d),
  warn: (e: string, d?: Record<string, unknown>) => write('warn', e, d),
  error: (e: string, d?: Record<string, unknown>) => write('error', e, d),
};
export const errInfo = (e: unknown) => {
  const x = e as { name?: string; code?: unknown; status?: unknown; message?: string };
  return { name: x?.name, code: x?.code, status: x?.status, message: String(x?.message ?? e).slice(0, 300) };
};
