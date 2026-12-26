import { env } from '../config/env';
import { email } from '../integrations/email';
import { type Id, Notification, Reminder, User } from '../models';
import { errInfo, log } from '../utils/logger';

export type NotifyCategory = 'tasks' | 'events' | 'goals' | 'reminders' | 'account';
interface Notice {
  category: NotifyCategory;
  title: string;
  message: string;
  link: string;
  dedupeKey: string;
  reminderId?: Id;
}
const isDuplicate = (e: unknown) => (e as { code?: number }).code === 11000;

/** Queues one notice on each channel the user allows. The dedupe key makes a repeated call harmless. */
export async function notify(userId: Id, n: Notice): Promise<{ inApp: boolean; email: boolean }> {
  const u = await User.findById(userId).select('emailVerified preferences.notifications').lean();
  const prefs = u?.preferences?.notifications;
  // Account alerts always reach the in-app inbox, whatever the preferences.
  if (!u || !prefs || (n.category !== 'account' && !prefs[n.category])) return { inApp: false, email: false };
  const use = { inApp: n.category === 'account' || !!prefs.inApp, email: !!prefs.email && u.emailVerified && !!email.provider };
  const add = (deliveryChannel: 'in_app' | 'email', extra: object) =>
    Notification.create({
      userId,
      type: n.category,
      title: n.title,
      message: n.message,
      link: n.link,
      reminderId: n.reminderId,
      deliveryChannel,
      dedupeKey: `${n.dedupeKey}:${deliveryChannel}`,
      ...extra,
    }).catch((e) => {
      if (!isDuplicate(e)) throw e;
    });
  if (use.inApp) await add('in_app', { status: 'delivered', deliveredAt: new Date() });
  if (use.email) await add('email', {});
  return use;
}

const MAX_ATTEMPTS = 5;
/** Sends queued email. A claim leases the row for five minutes, so a crashed worker's row is retried. */
export async function deliverEmails() {
  if (!email.provider) return;
  for (let i = 0; i < 50; i++) {
    const n = await Notification.findOneAndUpdate(
      {
        deliveryChannel: 'email',
        status: { $in: ['queued', 'sending'] },
        nextAttemptAt: { $lte: new Date() },
        attempts: { $lt: MAX_ATTEMPTS },
      },
      { status: 'sending', nextAttemptAt: new Date(Date.now() + 300_000), $inc: { attempts: 1 } },
      { sort: { nextAttemptAt: 1 }, returnDocument: 'after' },
    );
    if (!n) return;
    try {
      const u = await User.findById(n.userId).select('email').lean();
      if (!u) {
        await n.deleteOne();
        continue;
      }
      await email.provider.send({
        to: u.email,
        subject: n.title!,
        text: `${n.message}\n\n${env.WEB_APP_URL}${n.link}\n\nChange what you receive in Settings > Notifications.`,
        idempotencyKey: String(n._id),
      });
      await Notification.updateOne({ _id: n._id }, { status: 'delivered', deliveredAt: new Date() });
      if (n.reminderId) await Reminder.updateOne({ _id: n.reminderId }, { deliveryStatus: 'delivered' });
    } catch (e) {
      const dead = n.attempts >= MAX_ATTEMPTS;
      log.error('email_delivery_failed', { id: String(n._id), attempt: n.attempts, ...errInfo(e) });
      await Notification.updateOne(
        { _id: n._id },
        { status: dead ? 'failed' : 'queued', nextAttemptAt: new Date(Date.now() + 30_000 * 2 ** n.attempts) },
      );
      if (dead && n.reminderId) await Reminder.updateOne({ _id: n.reminderId, deliveryStatus: 'pending' }, { deliveryStatus: 'failed' });
    }
  }
}
