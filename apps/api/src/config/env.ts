import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

const here = path.dirname(fileURLToPath(import.meta.url));
// src/config and dist/ sit at different depths; both resolve to apps/api.
export const API_ROOT = path.basename(here) === 'config' ? path.resolve(here, '../..') : path.resolve(here, '..');
if (process.env.NODE_ENV !== 'test') dotenv.config({ path: path.join(API_ROOT, '.env'), quiet: true });

const opt = z
  .string()
  .trim()
  .transform((v) => v || undefined)
  .optional();
const int = (d: number) =>
  z
    .string()
    .optional()
    .transform((v) => (v ? Number(v) : d))
    .pipe(z.number().int().positive());
const choice = <const T extends [string, ...string[]]>(values: T) =>
  z
    .string()
    .trim()
    .toLowerCase()
    .transform((v) => v || undefined)
    .pipe(z.enum(values).optional())
    .optional();

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: int(5000),
    MONGODB_URI: z.string().min(1),
    REDIS_URL: opt,
    WEB_APP_URL: z.url().default('http://localhost:5173'),
    TRUST_PROXY: z
      .string()
      .optional()
      .transform((v) => Number(v || 0))
      .pipe(z.number().int().min(0)),
    RUN_WORKER: z
      .string()
      .default('true')
      .transform((v) => v !== 'false'),

    JWT_ACCESS_SECRET: z.string().min(32, 'must be at least 32 characters'),
    JWT_REFRESH_SECRET: z.string().min(32, 'must be at least 32 characters'),
    ACCESS_TOKEN_MINUTES: int(15),
    REFRESH_TOKEN_DAYS: int(30),

    AI_PROVIDER: choice(['anthropic', 'openai']),
    AI_API_KEY: opt,
    AI_MODEL: opt,
    AI_BASE_URL: opt,
    AI_EFFORT: z.enum(['low', 'medium', 'high', 'xhigh', 'max']).default('medium'),
    AI_DAILY_MESSAGE_LIMIT: int(200),

    EMBEDDING_PROVIDER: choice(['openai']),
    EMBEDDING_API_KEY: opt,
    EMBEDDING_MODEL: z.string().default('text-embedding-3-small'),

    WEB_SEARCH_PROVIDER: choice(['tavily', 'brave']),
    WEB_SEARCH_API_KEY: opt,

    STT_PROVIDER: choice(['openai']),
    STT_API_KEY: opt,
    STT_MODEL: z.string().default('gpt-4o-mini-transcribe'),
    TTS_PROVIDER: choice(['openai']),
    TTS_API_KEY: opt,
    TTS_MODEL: z.string().default('gpt-4o-mini-tts'),

    FILE_STORAGE_PROVIDER: z.enum(['local']).default('local'),
    FILE_STORAGE_PATH: z.string().default('storage'),
    MAX_UPLOAD_MB: int(15),

    EMAIL_PROVIDER: choice(['smtp', 'resend']),
    EMAIL_API_KEY: opt,
    EMAIL_FROM: opt,
    SMTP_URL: opt,
  })
  .superRefine((e, ctx) => {
    const need = (when: unknown, key: keyof typeof e, why: string) => {
      if (when && !e[key]) ctx.addIssue({ code: 'custom', path: [key], message: `required when ${why}` });
    };
    // The Anthropic SDK can also use an `ant auth login` profile, so its key is optional.
    need(e.AI_PROVIDER === 'openai', 'AI_API_KEY', 'AI_PROVIDER=openai');
    need(e.AI_PROVIDER === 'openai', 'AI_MODEL', 'AI_PROVIDER=openai');
    need(e.EMBEDDING_PROVIDER, 'EMBEDDING_API_KEY', 'EMBEDDING_PROVIDER is set');
    need(e.WEB_SEARCH_PROVIDER, 'WEB_SEARCH_API_KEY', 'WEB_SEARCH_PROVIDER is set');
    need(e.STT_PROVIDER, 'STT_API_KEY', 'STT_PROVIDER is set');
    need(e.TTS_PROVIDER, 'TTS_API_KEY', 'TTS_PROVIDER is set');
    need(e.EMAIL_PROVIDER, 'EMAIL_FROM', 'EMAIL_PROVIDER is set');
    need(e.EMAIL_PROVIDER === 'smtp', 'SMTP_URL', 'EMAIL_PROVIDER=smtp');
    need(e.EMAIL_PROVIDER === 'resend', 'EMAIL_API_KEY', 'EMAIL_PROVIDER=resend');
    if (e.JWT_ACCESS_SECRET === e.JWT_REFRESH_SECRET)
      ctx.addIssue({ code: 'custom', path: ['JWT_REFRESH_SECRET'], message: 'must differ from JWT_ACCESS_SECRET' });
    if (e.NODE_ENV === 'production' && !e.WEB_APP_URL.startsWith('https://') && !/\/\/(localhost|127\.)/.test(e.WEB_APP_URL))
      ctx.addIssue({ code: 'custom', path: ['WEB_APP_URL'], message: 'must use https in production' });
  });

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid configuration (run "npm run setup" to create apps/api/.env):');
  for (const i of parsed.error.issues) console.error(`  ${i.path.join('.')}: ${i.message}`);
  process.exit(1);
}
export const env = parsed.data;
