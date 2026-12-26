import { Router } from 'express';
import { DateTime } from 'luxon';
import { z } from 'zod';
import * as v from '@pa/shared-validation';
import { providers } from '../ai';
import { env } from '../config/env';
import { email } from '../integrations/email';
import { search } from '../integrations/search';
import { storage } from '../integrations/storage';
import { rateLimit, upload } from '../middleware';
import {
  ActionRequest,
  ActivityLog,
  CalendarEvent,
  Conversation,
  FileMeta,
  Goal,
  Memory,
  Notification,
  OWNED,
  Reminder,
  SearchHistory,
  Task,
  User,
} from '../models';
import { approveAction, closeAction, serializeAction } from '../services/actions';
import { record } from '../services/activity';
import { deleteAccount } from '../services/auth';
import { deleteFile, getFile, publicFile, saveFile } from '../services/files';
import { clearMemory, deleteMemory, memorySettings, saveMemory, updateMemory } from '../services/memory';
import { escapeRegex, records, type RecordType } from '../services/records';
import { explainSearch, webSearch } from '../services/search';
import { AppError, notFound } from '../utils/errors';

export const workspace = Router();
const id = (x: unknown) => v.objectId.parse(x);

/** Turns { a: { b: 1 } } into { 'a.b': 1 } so a partial update leaves sibling settings alone. */
const flatten = (o: Record<string, any>, prefix = ''): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(o)
      .filter(([, x]) => x !== undefined)
      .flatMap(([k, x]) => (x && typeof x === 'object' ? Object.entries(flatten(x, `${prefix}${k}.`)) : [[prefix + k, x]])),
  );

/* ---------- profile ---------- */
workspace.get('/users/me', (req, res) => res.json(req.user));
workspace.patch('/users/me', async (req, res) => {
  const b = v.updateProfileSchema.parse(req.body);
  if (b.profileImage && !(await getFile(req.actor.id, b.profileImage)).mimeType!.startsWith('image/'))
    throw new AppError(422, 'not_an_image', 'Choose an image file.');
  res.json(await User.findByIdAndUpdate(req.user._id, { $set: flatten(b) }, { returnDocument: 'after' }));
});
workspace.delete('/users/me', rateLimit('password', 10, 900), async (req, res) => {
  await deleteAccount(req.user._id, v.deleteAccountSchema.parse(req.body).password);
  res.clearCookie('pa_refresh', { path: '/api/v1/auth' }).status(204).end();
});
const HIDDEN = '-tokenHash -previousHash -pushToken -storageKey -vector -idempotencyKey';
workspace.get('/users/me/export', rateLimit('export', 5, 3600), async (req, res) => {
  const out: Record<string, unknown> = { exportedAt: new Date(), profile: req.user };
  for (const [name, model] of Object.entries(OWNED)) {
    if (name === 'oneTimeTokens' || name === 'memoryEmbeddings') continue;
    out[name] = await model
      .find({ userId: req.actor.id })
      .select(name === 'files' ? '+extractedText -storageKey' : HIDDEN)
      .lean();
  }
  await record(req.actor.id, 'data_exported', 'Exported account data');
  res.attachment('personal-assistant-export.json').send(JSON.stringify(out, null, 2));
});

/* ---------- tasks, reminders, events, goals, notes ---------- */
const RESOURCES: [string, RecordType][] = [
  ['/tasks', 'task'],
  ['/reminders', 'reminder'],
  ['/calendar/events', 'event'],
  ['/goals', 'goal'],
  ['/notes', 'note'],
];
for (const [path, type] of RESOURCES) {
  workspace.get(path, async (req, res) => res.json(await records.list(type, req.actor, req.query)));
  workspace.post(path, async (req, res) => res.status(201).json(await records.create(type, req.actor, req.body)));
  workspace.get(`${path}/:id`, async (req, res) => res.json(await records.get(type, req.actor, req.params.id)));
  workspace.patch(`${path}/:id`, async (req, res) => res.json(await records.update(type, req.actor, id(req.params.id), req.body)));
  workspace.delete(`${path}/:id`, async (req, res) => {
    const d = await records.remove(type, req.actor, req.params.id);
    await record(req.actor.id, `${type}_deleted`, `Deleted ${type}: ${d.title}`);
    res.status(204).end();
  });
}
workspace.post('/reminders/:id/snooze', async (req, res) => {
  const { minutes } = v.snoozeSchema.parse(req.body);
  const r = await Reminder.findOneAndUpdate(
    { _id: id(req.params.id), userId: req.actor.id, notificationStatus: { $ne: 'completed' } },
    { nextRunAt: new Date(Date.now() + minutes * 60_000), notificationStatus: 'scheduled', deliveryStatus: 'pending' },
    { returnDocument: 'after' },
  );
  if (!r) throw notFound('Reminder');
  res.json(r);
});
workspace.post('/reminders/:id/complete', async (req, res) => {
  const r = await Reminder.findOneAndUpdate(
    { _id: id(req.params.id), userId: req.actor.id },
    { notificationStatus: 'completed', nextRunAt: null },
    { returnDocument: 'after' },
  );
  if (!r) throw notFound('Reminder');
  res.json(r);
});

/* ---------- memory ---------- */
workspace.get('/memory/settings', async (req, res) => res.json(await memorySettings(req.actor.id)));
workspace.patch('/memory/settings', async (req, res) => {
  await User.updateOne({ _id: req.user._id }, { $set: flatten({ preferences: { memory: v.memorySettingsSchema.parse(req.body) } }) });
  res.json(await memorySettings(req.actor.id));
});
workspace.get('/memory', async (req, res) => {
  const { page, limit, q } = v.pageQuery.extend({ category: z.enum(v.MEMORY_CATEGORIES).optional() }).parse(req.query);
  const filter: Record<string, unknown> = { userId: req.actor.id };
  if (req.query.category) filter.category = req.query.category;
  if (q) filter.content = { $regex: escapeRegex(q), $options: 'i' };
  const [items, total] = await Promise.all([
    Memory.find(filter)
      .sort({ updatedAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Memory.countDocuments(filter),
  ]);
  res.json({ items, total, page, limit });
});
workspace.post('/memory', async (req, res) => res.status(201).json(await saveMemory(req.actor.id, v.memoryCreate.parse(req.body), 'user')));
workspace.patch('/memory/:id', async (req, res) =>
  res.json(await updateMemory(req.actor.id, req.params.id, v.memoryUpdate.parse(req.body))),
);
workspace.delete('/memory', async (req, res) => {
  const deleted = await clearMemory(req.actor.id);
  await record(req.actor.id, 'memory_cleared', `Cleared all saved memories (${deleted})`);
  res.json({ deleted });
});
workspace.delete('/memory/:id', async (req, res) => {
  await deleteMemory(req.actor.id, req.params.id);
  res.status(204).end();
});

/* ---------- files ---------- */
workspace.post('/files/upload', rateLimit('upload', 40, 600), upload.single('file'), async (req, res) => {
  if (!req.file) throw new AppError(422, 'no_file', 'Choose a file to upload.');
  // Multer reads multipart names as latin1; browsers send UTF-8.
  res.status(201).json(await saveFile(req.actor.id, Buffer.from(req.file.originalname, 'latin1').toString('utf8'), req.file.buffer));
});
workspace.get('/files', async (req, res) => {
  const { page, limit, q } = v.pageQuery.parse(req.query);
  const filter: Record<string, unknown> = { userId: req.actor.id, ...(q && { name: { $regex: escapeRegex(q), $options: 'i' } }) };
  const [items, total] = await Promise.all([
    FileMeta.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    FileMeta.countDocuments(filter),
  ]);
  res.json({ items: items.map(publicFile), total, page, limit });
});
workspace.get('/files/:id', async (req, res) => res.json(publicFile(await getFile(req.actor.id, id(req.params.id)))));
workspace.get('/files/:id/content', async (req, res) => {
  const f = await getFile(req.actor.id, id(req.params.id));
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.setHeader('Cache-Control', 'private, no-store');
  res
    .attachment(f.name!)
    .type(f.mimeType!)
    .send(await storage.get(f.storageKey));
});
workspace.delete('/files/:id', async (req, res) => {
  await deleteFile(req.actor.id, id(req.params.id));
  res.status(204).end();
});

/* ---------- actions ---------- */
workspace.get('/actions/pending', async (req, res) => {
  const rows = await ActionRequest.find({ userId: req.actor.id, approvalStatus: 'pending', expiresAt: { $gt: new Date() } })
    .sort({ createdAt: -1 })
    .limit(100)
    .lean();
  res.json(rows.map(serializeAction));
});
workspace.get('/actions/history', async (req, res) => {
  const { page, limit } = v.pageQuery.parse(req.query);
  const filter = { userId: req.actor.id };
  const [items, total] = await Promise.all([
    ActionRequest.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    ActionRequest.countDocuments(filter),
  ]);
  res.json({ items: items.map(serializeAction), total, page, limit });
});
workspace.post('/actions/:id/approve', async (req, res) => {
  const b = v.approveSchema.parse(req.body);
  res.json(await approveAction(req.actor, id(req.params.id), b.payloadHash, b.payload));
});
workspace.post('/actions/:id/reject', async (req, res) => res.json(await closeAction(req.actor, id(req.params.id), 'rejected')));
workspace.post('/actions/:id/cancel', async (req, res) => res.json(await closeAction(req.actor, id(req.params.id), 'cancelled')));
workspace.get('/activity', async (req, res) => {
  const { page, limit } = v.pageQuery.parse(req.query);
  const filter = { userId: req.actor.id };
  const [items, total] = await Promise.all([
    ActivityLog.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    ActivityLog.countDocuments(filter),
  ]);
  res.json({ items, total, page, limit });
});

/* ---------- search ---------- */
workspace.get('/search/history', async (req, res) => {
  const { page, limit } = v.pageQuery.parse(req.query);
  const filter = { userId: req.actor.id };
  const [items, total] = await Promise.all([
    SearchHistory.find(filter)
      .select('query category createdAt')
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    SearchHistory.countDocuments(filter),
  ]);
  res.json({ items, total, page, limit });
});
workspace.delete('/search/history', async (req, res) => {
  await SearchHistory.deleteMany({ userId: req.actor.id });
  res.status(204).end();
});
workspace.get('/search', rateLimit('search', 30, 60), async (req, res) => {
  const s = v.searchQuery.parse(req.query);
  res.json(await webSearch(req.actor.id, s.q, s.category, s.page));
});
workspace.post('/search/:id/explain', rateLimit('chat', 30, 60), async (req, res) => {
  const { question } = z.object({ question: z.string().trim().max(500).optional() }).parse(req.body ?? {});
  res.json({ text: await explainSearch(req.actor.id, id(req.params.id), question) });
});

/* ---------- notifications ---------- */
const inbox = (userId: string) => ({ userId, deliveryChannel: 'in_app' as const });
workspace.get('/notifications', async (req, res) => {
  const { page, limit } = v.pageQuery.parse(req.query);
  const filter = inbox(req.actor.id);
  const [items, total, unread] = await Promise.all([
    Notification.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .select('type title message link readAt createdAt')
      .lean(),
    Notification.countDocuments(filter),
    Notification.countDocuments({ ...filter, readAt: null }),
  ]);
  res.json({ items, total, page, limit, unread });
});
workspace.post('/notifications/read-all', async (req, res) => {
  await Notification.updateMany({ ...inbox(req.actor.id), readAt: null }, { readAt: new Date() });
  res.status(204).end();
});
workspace.post('/notifications/:id/read', async (req, res) => {
  await Notification.updateOne({ ...inbox(req.actor.id), _id: id(req.params.id), readAt: null }, { readAt: new Date() });
  res.status(204).end();
});

/* ---------- dashboard ---------- */
workspace.get('/dashboard', async (req, res) => {
  const { id: userId, timezone } = req.actor;
  const now = DateTime.now().setZone(timezone);
  const start = now.startOf('day'),
    end = now.endOf('day'),
    first = start.minus({ days: 13 });
  const open = { userId, status: { $in: ['pending', 'in_progress'] as ('pending' | 'in_progress')[] } };
  const [todayTasks, overdueCount, reminders, events, goals, conversations, pendingActions, openTasks, done] = await Promise.all([
    Task.find({ ...open, dueDate: { $ne: null, $lte: end.toJSDate() } })
      .sort({ dueDate: 1 })
      .limit(20)
      .lean(),
    Task.countDocuments({ ...open, dueDate: { $ne: null, $lt: now.toJSDate() } }),
    Reminder.find({ userId, notificationStatus: 'scheduled' }).sort({ nextRunAt: 1 }).limit(5).lean(),
    CalendarEvent.find({ userId, endAt: { $gte: now.toJSDate() }, startAt: { $lte: end.plus({ days: 7 }).toJSDate() } })
      .sort({ startAt: 1 })
      .limit(6)
      .lean(),
    Goal.find({ userId, status: 'active' }).sort({ targetDate: 1 }).limit(5).lean(),
    Conversation.find({ userId, status: 'active' }).sort({ updatedAt: -1 }).limit(5).lean(),
    ActionRequest.countDocuments({ userId, approvalStatus: 'pending', expiresAt: { $gt: new Date() } }),
    Task.countDocuments(open),
    Task.find({ userId, completedAt: { $gte: first.toJSDate() } })
      .select('completedAt')
      .lean(),
  ]);
  const daily = Array.from({ length: 14 }, (_, i) => ({ date: first.plus({ days: i }).toISODate()!, completed: 0 }));
  const byDay = new Map(daily.map((d) => [d.date, d]));
  for (const t of done) {
    const d = byDay.get(DateTime.fromJSDate(t.completedAt!, { zone: timezone }).toISODate()!);
    if (d) d.completed++;
  }
  const week = now.startOf('week').toISODate()!;
  res.json({
    todayTasks,
    overdueCount,
    reminders,
    events,
    goals,
    conversations,
    pendingActions,
    stats: {
      openTasks,
      completedToday: daily.at(-1)!.completed,
      completedThisWeek: daily.filter((d) => d.date >= week).reduce((n, d) => n + d.completed, 0),
      daily,
    },
  });
});

/** What this server can really do right now, so the interface never offers a dead control. */
workspace.get('/capabilities', (_req, res) =>
  res.json({
    ai: { available: !!providers.text, provider: providers.text?.name ?? null, model: providers.text?.model ?? null },
    search: { available: !!search.provider, provider: search.provider?.name ?? null },
    stt: { available: !!providers.stt },
    tts: { available: !!providers.tts, voices: providers.tts?.voices ?? [] },
    semanticMemory: { available: !!providers.embeddings },
    email: { available: !!email.provider },
    maxUploadMb: env.MAX_UPLOAD_MB,
  }),
);
