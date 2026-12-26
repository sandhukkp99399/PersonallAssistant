import { beforeEach, expect, it } from 'vitest';
import { email } from '../src/integrations/email';
import { ActionRequest, Goal, Memory, Task, User } from '../src/models';
import { runActionCleanup } from '../src/jobs/scheduler';
import { proposeAction } from '../src/services/actions';
import { newUser, type TestUser, useDatabase } from './helpers';

useDatabase();
let u: TestUser;
beforeEach(async () => {
  u = await newUser('Asia/Kolkata');
});
const approve = (a: { _id: string; payloadHash: string }, payload?: object, who = u) =>
  who.post(`/actions/${a._id}/approve`).send({ payloadHash: a.payloadHash, payload });

it('changes nothing until approved, then creates exactly one task under concurrent approvals', async () => {
  const a = await proposeAction(u.actor, 'create_task', { title: 'Study', dueDate: '2030-01-31T18:00' });
  expect(a).toMatchObject({ status: 'pending_approval', actionPayload: { dueDate: '2030-01-31T12:30:00.000Z' } });
  expect(await Task.countDocuments({ userId: u.id })).toBe(0);
  const codes = (await Promise.all(Array.from({ length: 6 }, () => approve(a)))).map((r) => r.status).sort();
  expect(codes).toEqual([200, 409, 409, 409, 409, 409]);
  expect(await Task.countDocuments({ userId: u.id })).toBe(1);
  expect((await u.get('/actions/history')).body.items[0].status).toBe('completed');
  expect((await u.get('/activity')).body.items[0].summary).toBe('Create task: Study');
});
it('refuses another user’s approval, a stale card and an expired request', async () => {
  const other = await newUser();
  const a = await proposeAction(u.actor, 'create_task', { title: 'x' });
  await approve(a, undefined, other).expect(404);
  await other.post(`/actions/${a._id}/reject`).expect(404);
  expect((await approve({ ...a, payloadHash: '0'.repeat(64) }).expect(409)).body.error.code).toBe('payload_changed');
  await ActionRequest.updateOne({ _id: a._id }, { expiresAt: new Date(Date.now() - 1) });
  expect((await approve(a).expect(410)).body.error.code).toBe('action_expired');
  expect(await Task.countDocuments({ userId: u.id })).toBe(0);
});
it('runs the user’s edited version, but validates it and never lets it retarget', async () => {
  const [t1, t2] = [await Task.create({ userId: u.id, title: 'one' }), await Task.create({ userId: u.id, title: 'two' })];
  const a = await proposeAction(u.actor, 'update_task', { id: String(t1._id), title: 'uno' });
  expect(a.before).toEqual({ title: 'one' });
  await approve(a, { title: '' }).expect(422);
  await approve(a, { title: 'ok', userId: 'x' }).expect(422);
  await approve(a, { id: String(t2._id), title: 'edited' }).expect(200);
  expect((await Task.findById(t1._id))!.title).toBe('edited');
  expect((await Task.findById(t2._id))!.title).toBe('two');
});
it('cannot target another user’s records or unknown actions', async () => {
  const other = await newUser();
  const t = await Task.create({ userId: other.id, title: 'private' });
  await expect(proposeAction(u.actor, 'delete_task', { id: String(t._id) })).rejects.toMatchObject({ status: 404 });
  await expect(proposeAction(u.actor, 'create_task', { title: 'x', goalId: String(t._id), userId: other.id })).rejects.toThrow();
  await expect(proposeAction(u.actor, 'constructor', {})).rejects.toMatchObject({ code: 'unknown_action' });
  await expect(proposeAction(u.actor, 'create_reminder', { title: 'late', scheduledAt: '2020-01-01T10:00' })).rejects.toMatchObject({
    code: 'in_past',
  });
});
it('rejected and cancelled actions can no longer run', async () => {
  for (const verb of ['reject', 'cancel']) {
    const a = await proposeAction(u.actor, 'create_task', { title: verb });
    await u.post(`/actions/${a._id}/${verb}`).expect(200);
    await approve(a).expect(409);
  }
  expect(await Task.countDocuments({ userId: u.id })).toBe(0);
});
it('creates a goal with linked tasks from one plan', async () => {
  const a = await proposeAction(u.actor, 'create_plan', { title: 'Learn React', tasks: [{ title: 'JSX' }, { title: 'Hooks' }] });
  await approve(a).expect(200);
  const g = await Goal.findOne({ userId: u.id });
  expect(await Task.countDocuments({ userId: u.id, goalId: g!._id })).toBe(2);
});
it('blocks secrets and sensitive facts from memory, and honors the off switch at approval time', async () => {
  const save = (content: string) => proposeAction(u.actor, 'save_memory', { category: 'context', content });
  for (const s of ['My password is hunter2', 'Card 4111 1111 1111 1111', 'Was diagnosed with diabetes'])
    await expect(save(s)).rejects.toMatchObject({ code: 'sensitive_memory' });
  const a = await save('Prefers morning study sessions');
  await u.patch('/memory/settings').send({ enabled: false }).expect(200);
  await approve(a).expect(409);
  expect(await Memory.countDocuments({ userId: u.id })).toBe(0);
  await u.patch('/memory/settings').send({ enabled: true });
  await approve(a).expect(200);
  expect(await Memory.findOne({ userId: u.id })).toMatchObject({ source: 'assistant', consentStatus: 'approved' });
});
it('sends email only after approval, from a verified account, and reports failure honestly', async () => {
  const mail = { to: 'friend@example.com', subject: 'Hi', body: 'Hello' };
  await expect(proposeAction(u.actor, 'send_email', mail)).rejects.toMatchObject({ code: 'not_configured' });
  const sent: object[] = [];
  let broken = false;
  email.provider = {
    name: 'test',
    async send(m) {
      if (broken) throw new Error('smtp down');
      sent.push(m);
    },
  };
  try {
    await expect(proposeAction(u.actor, 'send_email', mail)).rejects.toMatchObject({ code: 'email_unverified' });
    await User.updateOne({ _id: u.id }, { emailVerified: true });
    const a = await proposeAction(u.actor, 'send_email', mail);
    expect(a.external).toBe(true);
    expect(sent).toHaveLength(0);
    await approve(a).expect(200);
    expect(sent).toHaveLength(1);
    broken = true;
    const b = (await approve(await proposeAction(u.actor, 'send_email', mail)).expect(200)).body;
    expect(b).toMatchObject({ status: 'failed', result: { error: expect.stringContaining('unknown') } });
  } finally {
    email.provider = null;
  }
});
it('cleans up expired and interrupted actions without rerunning them', async () => {
  const a = await proposeAction(u.actor, 'create_task', { title: 'a' });
  const b = await proposeAction(u.actor, 'create_task', { title: 'b' });
  await ActionRequest.updateOne({ _id: a._id }, { expiresAt: new Date(0) });
  await ActionRequest.updateOne({ _id: b._id }, { approvalStatus: 'approved', executionStatus: 'executing', approvedAt: new Date(0) });
  await runActionCleanup();
  const by = Object.fromEntries((await u.get('/actions/history')).body.items.map((x: any) => [x.summary, x.status]));
  expect(by).toEqual({ a: 'expired', b: 'failed' });
  expect(await Task.countDocuments({ userId: u.id })).toBe(0);
});
