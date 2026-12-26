import { beforeEach, expect, it } from 'vitest';
import { email } from '../src/integrations/email';
import { runReminders, runUpcoming } from '../src/jobs/scheduler';
import { Notification, Reminder, Task, User } from '../src/models';
import { deliverEmails } from '../src/services/notifications';
import { nextOccurrence } from '../src/utils/time';
import { newUser, type TestUser, useDatabase } from './helpers';

useDatabase();
let u: TestUser;
beforeEach(async () => {
  u = await newUser('America/New_York');
});
const make = async (over: object = {}) => {
  const r = (
    await u
      .post('/reminders')
      .send({ title: 'Stretch', scheduledAt: new Date(Date.now() + 3600_000).toISOString(), ...over })
      .expect(201)
  ).body;
  return r._id as string;
};
const later = new Date(Date.now() + 2 * 3600_000);
const inbox = async () => (await u.get('/notifications')).body;

it('fires a due reminder once, even with several workers', async () => {
  const id = await make();
  await runReminders();
  expect((await inbox()).total).toBe(0);
  await Promise.all([runReminders(later), runReminders(later), runReminders(later)]);
  expect(await inbox()).toMatchObject({ total: 1, unread: 1, items: [{ title: 'Reminder: Stretch' }] });
  expect(await Reminder.findById(id)).toMatchObject({ notificationStatus: 'fired', deliveryStatus: 'delivered', nextRunAt: null });
});
it('reschedules recurring reminders and collapses missed ones after downtime', async () => {
  const id = await make({ recurrence: 'daily' });
  const back = new Date(Date.now() + 5 * 864e5);
  await runReminders(back);
  expect((await inbox()).total).toBe(1);
  const r = (await Reminder.findById(id))!;
  expect(r.notificationStatus).toBe('scheduled');
  expect(+r.nextRunAt!).toBeGreaterThan(+back);
});
it('snoozes and completes', async () => {
  const id = await make();
  await runReminders(later);
  await u.post(`/reminders/${id}/snooze`).send({ minutes: 10 }).expect(200);
  await runReminders(later);
  expect((await inbox()).total).toBe(2);
  await u.post(`/reminders/${id}/complete`).expect(200);
  await runReminders(new Date(Date.now() + 9e8));
  expect((await inbox()).total).toBe(2);
});
it('respects notification preferences', async () => {
  await u.patch('/users/me').send({ preferences: { notifications: { reminders: false } } });
  const id = await make();
  await runReminders(later);
  expect((await inbox()).total).toBe(0);
  expect((await Reminder.findById(id))!.deliveryStatus).toBe('muted');
});
it('warns about a due task once', async () => {
  await Task.create({ userId: u.id, title: 'Essay', dueDate: new Date(Date.now() + 1800_000) });
  await runUpcoming();
  await runUpcoming();
  expect((await inbox()).items.map((n: any) => n.title)).toEqual(['Due soon: Essay']);
});
it('retries failed email and gives up visibly', async () => {
  await User.updateOne({ _id: u.id }, { emailVerified: true });
  let sent = 0,
    down = true;
  email.provider = {
    name: 'test',
    async send() {
      if (down) throw new Error('down');
      sent++;
    },
  };
  try {
    await make();
    await runReminders(later);
    await deliverEmails();
    const row = () => Notification.findOne({ userId: u.id, deliveryChannel: 'email' });
    expect(await row()).toMatchObject({ status: 'queued', attempts: 1 });
    down = false;
    await Notification.updateMany({}, { nextAttemptAt: new Date(0) });
    await deliverEmails();
    await deliverEmails();
    expect([sent, (await row())!.status]).toEqual([1, 'delivered']);
    down = true;
    await Notification.updateMany({ deliveryChannel: 'email' }, { status: 'queued', attempts: 4, nextAttemptAt: new Date(0) });
    await deliverEmails();
    expect((await row())!.status).toBe('failed');
  } finally {
    email.provider = null;
  }
});
it('keeps wall-clock time across daylight saving and returns to the 31st', () => {
  const next = (a: string, r: any, after: string) => nextOccurrence(new Date(a), r, 'America/New_York', new Date(after))!.toISOString();
  expect(next('2026-03-07T14:00:00Z', 'daily', '2026-03-07T15:00:00Z')).toBe('2026-03-08T13:00:00.000Z');
  expect(next('2026-01-31T15:00:00Z', 'monthly', '2026-02-28T16:00:00Z')).toBe('2026-03-31T14:00:00.000Z');
  expect(next('2026-01-02T15:00:00Z', 'weekdays', '2026-01-02T16:00:00Z')).toBe('2026-01-05T15:00:00.000Z');
  expect(nextOccurrence(new Date(), 'none', 'UTC', new Date())).toBeNull();
});
