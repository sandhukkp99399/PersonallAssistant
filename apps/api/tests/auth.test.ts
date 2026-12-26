import request from 'supertest';
import { expect, it } from 'vitest';
import { email } from '../src/integrations/email';
import { Session, Task, User } from '../src/models';
import { app, newUser, PASSWORD, useDatabase } from './helpers';

useDatabase();
const web = () => request.agent(app).set('X-Client-Type', 'web');
const url = (p: string) => `/api/v1/auth${p}`;

it('registers, keeps the hash private, and signs in with a cookie session', async () => {
  const a = web();
  const r = await a
    .post(url('/register'))
    .send({ name: 'Asha', email: 'Asha@Example.com', password: PASSWORD, timezone: 'Asia/Kolkata' })
    .expect(201);
  expect(r.body.user).toMatchObject({ email: 'asha@example.com', timezone: 'Asia/Kolkata' });
  expect(JSON.stringify(r.body)).not.toContain('passwordHash');
  expect(r.body.refreshToken).toBeUndefined();
  expect(r.headers['set-cookie']![0]).toMatch(/HttpOnly.*SameSite=Strict/);
  expect((await User.findOne({ email: 'asha@example.com' }).select('+passwordHash'))!.passwordHash).toMatch(/^\$2/);
  await a.post(url('/register')).send({ name: 'B', email: 'asha@example.com', password: PASSWORD }).expect(409);
  const l = await a.post(url('/login')).send({ email: 'asha@example.com', password: PASSWORD }).expect(200);
  expect(JSON.stringify(l.body)).not.toContain('passwordHash');
  await a.get(url('/me')).set('Authorization', `Bearer ${l.body.accessToken}`).expect(200);
  await a.post(url('/refresh')).expect(200);
});
it('rejects weak input and wrong passwords, and limits guessing', async () => {
  const u = await newUser();
  const bad = await web().post(url('/register')).send({ name: '', email: 'x', password: 'short' }).expect(422);
  expect(Object.keys(bad.body.error.fields).sort()).toEqual(['email', 'name', 'password']);
  await web()
    .post(url('/login'))
    .send({ email: { $gt: '' }, password: 'x' })
    .expect(422);
  const codes = [];
  for (let i = 0; i < 11; i++) codes.push((await web().post(url('/login')).send({ email: u.user.email, password: 'nope' })).status);
  expect(codes).toEqual([...Array(10).fill(401), 429]);
});
it('rotates mobile refresh tokens and ends the session when an old one is replayed', async () => {
  const u = await newUser();
  const m = () => request(app).post(url('/refresh')).set('X-Client-Type', 'mobile');
  const login = await request(app)
    .post(url('/login'))
    .set('X-Client-Type', 'mobile')
    .send({ email: u.user.email, password: PASSWORD })
    .expect(200);
  expect(login.headers['set-cookie']).toBeUndefined();
  const first = login.body.refreshToken;
  const second = (await m().send({ refreshToken: first }).expect(200)).body;
  expect(second.refreshToken).not.toBe(first);
  // A second tab racing with the same token is tolerated briefly, without a new refresh token.
  expect((await m().send({ refreshToken: first }).expect(200)).body.refreshToken).toBeUndefined();
  await Session.updateMany({ userId: u.id, previousHash: { $exists: true } }, { rotatedAt: new Date(Date.now() - 60_000) });
  expect((await m().send({ refreshToken: first }).expect(401)).body.error.code).toBe('token_reused');
  await m().send({ refreshToken: second.refreshToken }).expect(401);
  await request(app).get(url('/me')).set('Authorization', `Bearer ${second.accessToken}`).expect(401);
});
it('logs out one device or all of them at once', async () => {
  const u = await newUser();
  const other = (await request(app).post(url('/login')).send({ email: u.user.email, password: PASSWORD })).body.accessToken;
  const sessions = (await u.get('/auth/sessions').expect(200)).body;
  await u.del(`/auth/sessions/${sessions.find((s: any) => !s.current)._id}`).expect(204);
  await request(app).get(url('/me')).set('Authorization', `Bearer ${other}`).expect(401);
  await u.post('/auth/logout-all').expect(204);
  await u.get('/users/me').expect(401);
});
it('verifies email and resets a password with single-use links', async () => {
  const sent: { to: string; text: string }[] = [];
  email.provider = {
    name: 'test',
    async send(m) {
      sent.push(m);
    },
  };
  try {
    const u = await newUser();
    const token = () => sent.at(-1)!.text.match(/token=([\w-]+)/)![1];
    await request(app).post(url('/verify-email')).send({ token: token() }).expect(200);
    expect((await u.get('/users/me')).body.emailVerified).toBe(true);
    const unknown = await request(app).post(url('/forgot-password')).send({ email: 'nobody@example.com' }).expect(200);
    const known = await request(app).post(url('/forgot-password')).send({ email: u.user.email }).expect(200);
    expect(known.body).toEqual(unknown.body);
    await expect.poll(() => sent.at(-1)!.text).toContain('/reset-password#');
    const t = token();
    await request(app).post(url('/reset-password')).send({ token: t, password: 'a-brand-new-password' }).expect(200);
    await request(app).post(url('/reset-password')).send({ token: t, password: 'another-new-password' }).expect(400);
    await u.get('/users/me').expect(401);
    await request(app).post(url('/login')).send({ email: u.user.email, password: 'a-brand-new-password' }).expect(200);
  } finally {
    email.provider = null;
  }
});
it('exports a user’s data without secrets, then deletes only that account', async () => {
  const [a, b] = [await newUser(), await newUser()];
  await a.post('/tasks').send({ title: 'mine' }).expect(201);
  await b.post('/tasks').send({ title: 'theirs' }).expect(201);
  const dump = (await a.get('/users/me/export').expect(200)).text;
  expect(dump).toContain('mine');
  expect(dump).not.toMatch(/theirs|passwordHash|tokenHash|storageKey/);
  await a.del('/users/me').send({ password: 'wrong' }).expect(403);
  await a.del('/users/me').send({ password: PASSWORD }).expect(204);
  await a.get('/users/me').expect(401);
  expect(await Task.countDocuments({ userId: a.id })).toBe(0);
  expect(await Task.countDocuments({ userId: b.id })).toBe(1);
});
it('requires a session on every private route', async () => {
  for (const p of [
    '/users/me',
    '/tasks',
    '/memory',
    '/files',
    '/actions/pending',
    '/dashboard',
    '/search?q=x',
    '/assistant/conversations',
    '/notifications',
    '/activity',
  ])
    await request(app).get(`/api/v1${p}`).expect(401);
});
