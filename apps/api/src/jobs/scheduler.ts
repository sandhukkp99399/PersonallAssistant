import { DateTime } from 'luxon';
import { ActionRequest, CalendarEvent, Goal, Reminder, Task, User } from '../models';
import { deliverEmails, notify } from '../services/notifications';
import { errInfo, log } from '../utils/logger';
import { nextOccurrence } from '../utils/time';

const TICK_MS = 10_000;
const local = (d: Date, tz: string) => DateTime.fromJSDate(d, { zone: tz }).toFormat('ccc d LLL, h:mm a');

/**
 * Fires due reminders. The schedule lives in MongoDB, so a restart or outage delays a reminder but never
 * loses it. The notification is keyed by occurrence and the schedule advances only if unchanged, which
 * makes a crash between the two steps, or several workers at once, safe.
 */
export async function runReminders(now = new Date()) {
  const due = await Reminder.find({ notificationStatus: 'scheduled', nextRunAt: { $lte: now } })
    .sort({ nextRunAt: 1 })
    .limit(200)
    .lean();
  for (const r of due) {
    try {
      const at = r.nextRunAt!;
      const sent = await notify(r.userId, {
        category: 'reminders',
        title: `Reminder: ${r.title}`,
        message: r.description || `Scheduled for ${local(at, r.timezone)}`,
        link: '/tasks?tab=reminders',
        dedupeKey: `reminder:${r._id}:${+at}`,
        reminderId: r._id,
      });
      const next = nextOccurrence(r.scheduledAt, r.recurrence, r.timezone, now);
      await Reminder.updateOne(
        { _id: r._id, nextRunAt: at, notificationStatus: 'scheduled' },
        {
          lastFiredAt: now,
          nextRunAt: next,
          notificationStatus: next ? 'scheduled' : 'fired',
          deliveryStatus: sent.inApp ? 'delivered' : sent.email ? 'pending' : 'muted',
        },
      );
    } catch (e) {
      log.error('reminder_failed', { id: String(r._id), ...errInfo(e) });
    }
  }
}

/** Heads-up notices for tasks due within an hour, events within 15 minutes and goals within a day. */
export async function runUpcoming(now = new Date()) {
  const within = (minutes: number) => ({ $gt: now, $lte: new Date(+now + minutes * 60_000) });
  const [tasks, events, goals] = await Promise.all([
    Task.find({ status: { $in: ['pending', 'in_progress'] }, dueDate: within(60) })
      .limit(500)
      .lean(),
    CalendarEvent.find({ startAt: within(15) })
      .limit(500)
      .lean(),
    Goal.find({ status: 'active', targetDate: within(1440) })
      .limit(500)
      .lean(),
  ]);
  const zones = new Map(
    (
      await User.find({ _id: { $in: [...tasks, ...goals].map((x) => x.userId) } })
        .select('timezone')
        .lean()
    ).map((u) => [String(u._id), u.timezone]),
  );
  const tz = (id: unknown) => zones.get(String(id)) ?? 'UTC';
  for (const t of tasks)
    await notify(t.userId, {
      category: 'tasks',
      title: `Due soon: ${t.title}`,
      message: `Due ${local(t.dueDate!, tz(t.userId))}`,
      link: '/tasks',
      dedupeKey: `task:${t._id}:${+t.dueDate!}`,
    });
  for (const e of events)
    await notify(e.userId, {
      category: 'events',
      title: `Starting soon: ${e.title}`,
      message: `${local(e.startAt, e.timezone)}${e.location ? ` at ${e.location}` : ''}`,
      link: '/calendar',
      dedupeKey: `event:${e._id}:${+e.startAt}`,
    });
  for (const g of goals)
    await notify(g.userId, {
      category: 'goals',
      title: `Goal deadline: ${g.title}`,
      message: `Target date ${local(g.targetDate!, tz(g.userId))}, ${g.progress}% done`,
      link: '/goals',
      dedupeKey: `goal:${g._id}:${+g.targetDate!}`,
    });
}

export async function runActionCleanup(now = new Date()) {
  await ActionRequest.updateMany({ approvalStatus: 'pending', expiresAt: { $lte: now } }, { approvalStatus: 'expired' });
  // The process died mid-action. Report it as unknown instead of silently running it twice.
  await ActionRequest.updateMany(
    { executionStatus: 'executing', approvedAt: { $lte: new Date(+now - 300_000) } },
    {
      executionStatus: 'failed',
      result: { error: 'The server stopped while this was running. Check whether it took effect before trying again.' },
    },
  );
}

export function startScheduler() {
  let stopped = false;
  let timer: NodeJS.Timeout;
  let running: Promise<void> = Promise.resolve();
  const tick = async () => {
    for (const job of [runReminders, runUpcoming, runActionCleanup, deliverEmails])
      await job().catch((e) => log.error('job_failed', { job: job.name, ...errInfo(e) }));
    if (!stopped) timer = setTimeout(() => (running = tick()), TICK_MS);
  };
  running = tick();
  return async () => {
    stopped = true;
    clearTimeout(timer);
    await running;
  };
}
