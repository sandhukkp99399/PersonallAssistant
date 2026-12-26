import { rm } from 'node:fs/promises';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll } from 'vitest';
import type { ChatEvent } from '@pa/shared-types';
import { providers, type TextRequest, type TextResult } from '../src/ai';
import { createApp } from '../src/app';
import { register } from '../src/services/auth';

export const app = createApp();
export const PASSWORD = 'correct-horse-battery';
export function useDatabase() {
  beforeAll(async () => {
    await mongoose.connect(process.env.MONGODB_URI!);
    await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
  });
  afterAll(async () => {
    if (!mongoose.connection.name.startsWith('pa_test_')) throw new Error('Refusing to drop a non-test database');
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    await rm(process.env.FILE_STORAGE_PATH!, { recursive: true, force: true });
  });
}
let n = 0;
export async function newUser(timezone = 'UTC') {
  const { user, accessToken } = await register(
    { name: `User ${++n}`, email: `user${n}@example.com`, password: PASSWORD, timezone },
    { device: 'test', ip: '', client: 'web' },
  );
  const call = (method: 'get' | 'post' | 'patch' | 'delete' | 'put') => (path: string) =>
    request(app)[method](`/api/v1${path}`).set('Authorization', `Bearer ${accessToken}`);
  return {
    user,
    id: String(user._id),
    actor: { id: String(user._id), timezone },
    accessToken,
    get: call('get'),
    post: call('post'),
    patch: call('patch'),
    del: call('delete'),
    put: call('put'),
  };
}
export type TestUser = Awaited<ReturnType<typeof newUser>>;

/** Scripted stand-in for the AI vendor. Exists only in tests; the app has no simulated provider. */
export function scriptAi(...steps: (Partial<TextResult> | ((r: TextRequest) => Partial<TextResult> | Promise<Partial<TextResult>>))[]) {
  const seen: TextRequest[] = [];
  providers.text = {
    name: 'scripted',
    model: 'test',
    async stream(req) {
      seen.push({ ...req, messages: structuredClone(req.messages) });
      const step = steps.shift();
      if (!step) throw new Error('No scripted step left');
      const out = typeof step === 'function' ? await step(req) : step;
      if (out.text) req.onText?.(out.text);
      return { text: '', toolCalls: [], stop: out.toolCalls?.length ? 'tools' : 'end', usage: { input: 1, output: 1 }, ...out };
    },
  };
  return seen;
}
export async function chat(u: TestUser, body: object): Promise<ChatEvent[]> {
  const res = await u.post('/assistant/chat').send(body).expect(200);
  return res.text
    .split('\n\n')
    .filter((l) => l.startsWith('data: '))
    .map((l) => JSON.parse(l.slice(6)));
}
export const find = <K extends ChatEvent['type']>(events: ChatEvent[], type: K) =>
  events.find((e) => e.type === type) as Extract<ChatEvent, { type: K }>;
