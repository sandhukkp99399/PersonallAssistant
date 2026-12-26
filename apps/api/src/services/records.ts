import type { Model } from 'mongoose';
import { z } from 'zod';
import * as v from '@pa/shared-validation';
import { CalendarEvent, Goal, Note, Reminder, Task } from '../models';
import { badRequest, notFound } from '../utils/errors';
import { nextOccurrence, toDate } from '../utils/time';

/** Who is acting. Always built from the authenticated session, never from request or model input. */
export interface Actor {
  id: string;
  timezone: string;
}

type Doc = Record<string, any>;
interface Def {
  label: string;
  model: Model<any>;
  create: z.ZodObject;
  update: z.ZodObject;
  dates: string[];
  sort: Record<string, 1 | -1>;
  search: string[];
  filters: z.ZodObject;
  filter?: (q: Doc, actor: Actor) => Doc;
  /** Derives fields and checks cross-field rules. `current` is null when creating. */
  finalize?: (next: Doc, current: Doc | null, actor: Actor) => Promise<void> | void;
}
const range = (field: string) => (q: Doc, a: Actor) => {
  const r: Doc = {};
  if (q.from) r.$gte = toDate(q.from, a.timezone);
  if (q.to) r.$lte = toDate(q.to, a.timezone);
  return Object.keys(r).length ? { [field]: r } : {};
};
const fromTo = { from: v.dateTime.optional(), to: v.dateTime.optional() };

const defs = {
  task: {
    label: 'Task',
    model: Task,
    create: v.taskCreate,
    update: v.taskUpdate,
    dates: ['dueDate'],
    sort: { dueDate: 1, createdAt: -1 },
    search: ['title', 'description', 'category'],
    filters: z.object({
      status: z.enum([...v.TASK_STATUSES, 'open']).optional(),
      priority: z.enum(v.PRIORITIES).optional(),
      category: z.string().max(60).optional(),
      goalId: v.objectId.optional(),
      ...fromTo,
    }),
    filter: (q, a) => ({
      ...(q.status === 'open' ? { status: { $in: ['pending', 'in_progress'] } } : q.status ? { status: q.status } : {}),
      ...(q.priority && { priority: q.priority }),
      ...(q.category && { category: q.category }),
      ...(q.goalId && { goalId: q.goalId }),
      ...range('dueDate')(q, a),
    }),
    async finalize(next, current, actor) {
      if (next.goalId && !(await Goal.exists({ _id: next.goalId, userId: actor.id }))) throw notFound('Goal');
      if (next.status && next.status !== current?.status)
        next.completedAt = next.status === 'completed' ? new Date() : next.status === 'archived' ? (current?.completedAt ?? null) : null;
    },
  },
  reminder: {
    label: 'Reminder',
    model: Reminder,
    create: v.reminderCreate,
    update: v.reminderUpdate,
    dates: ['scheduledAt'],
    sort: { nextRunAt: 1, createdAt: -1 },
    search: ['title', 'description'],
    filters: z.object({ status: z.enum(['scheduled', 'fired', 'completed']).optional(), ...fromTo }),
    filter: (q, a) => ({ ...(q.status && { notificationStatus: q.status }), ...range('nextRunAt')(q, a) }),
    finalize(next, current, actor) {
      if (current && !next.scheduledAt && !next.recurrence) return;
      const at: Date = next.scheduledAt ?? current?.scheduledAt;
      const now = new Date();
      const next1 = +at > +now - 60_000 ? at : nextOccurrence(at, next.recurrence ?? current?.recurrence ?? 'none', actor.timezone, now);
      if (!next1) throw badRequest('That reminder time has already passed. Choose a future time.', 'in_past');
      Object.assign(next, { timezone: actor.timezone, nextRunAt: next1, notificationStatus: 'scheduled', deliveryStatus: 'pending' });
    },
  },
  event: {
    label: 'Event',
    model: CalendarEvent,
    create: v.eventCreate,
    update: v.eventUpdate,
    dates: ['startAt', 'endAt'],
    sort: { startAt: 1 },
    search: ['title', 'description', 'location'],
    filters: z.object(fromTo),
    // Any event that overlaps the window, including one that began before it.
    filter: (q, a) => ({
      ...(q.from && { endAt: { $gte: toDate(q.from, a.timezone) } }),
      ...(q.to && { startAt: { $lte: toDate(q.to, a.timezone) } }),
    }),
    finalize(next, current, actor) {
      const start = next.startAt ?? current?.startAt,
        end = next.endAt ?? current?.endAt;
      if (+end <= +start) throw badRequest('The event must end after it starts.', 'invalid_range');
      if (!current) next.timezone = actor.timezone;
    },
  },
  goal: {
    label: 'Goal',
    model: Goal,
    create: v.goalCreate,
    update: v.goalUpdate,
    dates: ['targetDate'],
    sort: { status: 1, targetDate: 1, createdAt: -1 },
    search: ['title', 'description'],
    filters: z.object({ status: z.enum(v.GOAL_STATUSES).optional() }),
    filter: (q) => (q.status ? { status: q.status } : {}),
    finalize(next) {
      if (next.milestones?.length && next.progress === undefined)
        next.progress = Math.round((100 * next.milestones.filter((m: Doc) => m.done).length) / next.milestones.length);
      if (next.status === 'completed') next.progress = 100;
    },
  },
  note: {
    label: 'Note',
    model: Note,
    create: v.noteCreate,
    update: v.noteUpdate,
    dates: [],
    sort: { updatedAt: -1 },
    search: ['title', 'content', 'tags'],
    filters: z.object({ kind: z.enum(v.NOTE_KINDS).optional() }),
    filter: (q) => (q.kind ? { kind: q.kind } : {}),
  },
} satisfies Record<string, Def>;

export type RecordType = keyof typeof defs;
export const recordDef = (t: RecordType): Def => defs[t];
export const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function convert(def: Def, input: Doc, tz: string) {
  const out: Doc = Object.fromEntries(Object.entries(input).filter(([, val]) => val !== undefined));
  for (const f of def.dates) if (typeof out[f] === 'string') out[f] = toDate(out[f], tz);
  return out;
}

/** The single implementation of task, reminder, event, goal and note rules for web, mobile and AI actions. */
export const records = {
  async list(type: RecordType, actor: Actor, query: unknown) {
    const def = recordDef(type);
    const { page, limit, q } = v.pageQuery.parse(query);
    const filter: Doc = { ...def.filter?.(def.filters.parse(query), actor), userId: actor.id };
    if (q) filter.$or = def.search.map((f) => ({ [f]: { $regex: escapeRegex(q), $options: 'i' } }));
    const [items, total] = await Promise.all([
      def.model
        .find(filter)
        .sort(def.sort)
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      def.model.countDocuments(filter),
    ]);
    return { items, total, page, limit };
  },
  async get(type: RecordType, actor: Actor, id: string): Promise<Doc> {
    const def = recordDef(type);
    const doc = await def.model.findOne({ _id: v.objectId.parse(id), userId: actor.id }).lean();
    if (!doc) throw notFound(def.label);
    return doc as Doc;
  },
  async create(type: RecordType, actor: Actor, input: unknown, sourceActionId?: string): Promise<Doc> {
    const def = recordDef(type);
    const next = convert(def, def.create.parse(input), actor.timezone);
    if (sourceActionId) {
      const existing = await def.model.findOne({ sourceActionId, userId: actor.id }).lean();
      if (existing) return existing as Doc;
    }
    await def.finalize?.(next, null, actor);
    return (await def.model.create({ ...next, userId: actor.id, ...(sourceActionId && { sourceActionId }) })).toObject();
  },
  async update(type: RecordType, actor: Actor, id: string, input: unknown): Promise<Doc> {
    const def = recordDef(type);
    const next = convert(def, def.update.parse(input), actor.timezone);
    const current = await records.get(type, actor, id);
    await def.finalize?.(next, current, actor);
    const doc = await def.model
      .findOneAndUpdate({ _id: id, userId: actor.id }, { $set: next }, { returnDocument: 'after', runValidators: true })
      .lean();
    if (!doc) throw notFound(def.label);
    return doc as Doc;
  },
  async remove(type: RecordType, actor: Actor, id: string): Promise<Doc> {
    const def = recordDef(type);
    const doc = await def.model.findOneAndDelete({ _id: v.objectId.parse(id), userId: actor.id }).lean();
    if (!doc) throw notFound(def.label);
    if (type === 'goal') await Task.updateMany({ userId: actor.id, goalId: id }, { goalId: null });
    return doc as Doc;
  },
};
