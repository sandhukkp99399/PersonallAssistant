import { createHash, randomUUID } from 'node:crypto';
import { DateTime } from 'luxon';
import { z } from 'zod';
import type { ActionStatus } from '@pa/shared-types';
import * as v from '@pa/shared-validation';
import { email } from '../integrations/email';
import { ActionRequest, User } from '../models';
import { AppError, conflict, notConfigured, notFound } from '../utils/errors';
import { errInfo, log } from '../utils/logger';
import { toDate } from '../utils/time';
import { record } from './activity';
import { memoryBlock, memorySettings, saveMemory } from './memory';
import { type Actor, recordDef, records, type RecordType } from './records';

type Payload = Record<string, any>;
interface ActionDef {
  label: string;
  description: string;
  schema: z.ZodObject;
  /** Visible outside the platform (e.g. sends an email). */
  external?: boolean;
  destructive?: boolean;
  available?: (actor: Actor) => Promise<boolean>;
  /** Extra checks against live data. Runs when proposing and again right before executing. */
  check?: (actor: Actor, p: Payload) => Promise<Payload | null | void>;
  summary: (p: Payload, before: Payload | null) => string;
  execute: (actor: Actor, p: Payload, actionId: string) => Promise<{ recordId?: string; message: string }>;
}
const TTL_HOURS = 24;
const id = v.objectId.describe('The record id, exactly as returned by a list tool');
const DATES = new Set(['dueDate', 'scheduledAt', 'startAt', 'endAt', 'targetDate']);

const creates = (type: RecordType, extra = ''): ActionDef => ({
  label: `Create ${type}`,
  description: `Create a ${type}. ${extra}`,
  schema: recordDef(type).create,
  summary: (p) => p.title,
  async execute(actor, p, actionId) {
    const doc = await records.create(type, actor, p, actionId);
    return { recordId: String(doc._id), message: `${recordDef(type).label} "${doc.title}" was created.` };
  },
});
const updates = (type: RecordType, extra = ''): ActionDef => ({
  label: `Update ${type}`,
  description: `Change an existing ${type}. Send only the fields that change. ${extra}`,
  schema: recordDef(type).update.extend({ id }),
  check: (actor, p) => records.get(type, actor, p.id),
  summary: (p, before) => before?.title ?? p.title ?? '',
  async execute(actor, { id: rid, ...changes }) {
    const doc = await records.update(type, actor, rid, changes);
    return { recordId: rid, message: `${recordDef(type).label} "${doc.title}" was updated.` };
  },
});
const deletes = (type: RecordType): ActionDef => ({
  label: `Delete ${type}`,
  description: `Permanently delete a ${type}.`,
  schema: z.object({ id }),
  destructive: true,
  check: (actor, p) => records.get(type, actor, p.id),
  summary: (_p, before) => before?.title ?? '',
  async execute(actor, p) {
    const doc = await records.remove(type, actor, p.id);
    return { recordId: p.id, message: `${recordDef(type).label} "${doc.title}" was deleted.` };
  },
});

export const ACTIONS: Record<string, ActionDef> = {
  create_task: creates('task'),
  update_task: updates('task', 'Also use this to change its status.'),
  complete_task: {
    label: 'Complete task',
    description: 'Mark a task as completed.',
    schema: z.object({ id }),
    check: (a, p) => records.get('task', a, p.id),
    summary: (_p, before) => before?.title ?? '',
    async execute(actor, p) {
      const doc = await records.update('task', actor, p.id, { status: 'completed' });
      return { recordId: p.id, message: `Task "${doc.title}" was completed.` };
    },
  },
  delete_task: deletes('task'),
  create_reminder: creates('reminder', 'The user is notified at scheduledAt.'),
  update_reminder: updates('reminder'),
  delete_reminder: deletes('reminder'),
  create_event: creates('event', 'Adds it to the user’s calendar on this platform.'),
  update_event: updates('event'),
  delete_event: deletes('event'),
  create_goal: creates('goal'),
  update_goal: updates('goal'),
  save_note: creates(
    'note',
    'Use kind "draft" for prepared emails or messages, "plan" for study or weekly plans, "resource" with a url for a link worth keeping. Content is Markdown.',
  ),
  update_note: updates('note'),
  create_plan: {
    label: 'Create plan',
    description: 'Create a goal together with the tasks that lead to it. Use it to break a goal down or set up a study plan.',
    schema: v.planCreate,
    summary: (p) => `${p.title} (${p.tasks.length} ${p.tasks.length === 1 ? 'task' : 'tasks'})`,
    async execute(actor, { tasks, ...goal }, actionId) {
      const g = await records.create('goal', actor, goal, actionId);
      for (const [i, t] of tasks.entries()) await records.create('task', actor, { ...t, goalId: String(g._id) }, `${actionId}:${i}`);
      return {
        recordId: String(g._id),
        message: `Goal "${g.title}" was created with ${tasks.length} ${tasks.length === 1 ? 'task' : 'tasks'}.`,
      };
    },
  },
  save_memory: {
    label: 'Save memory',
    schema: v.memoryCreate,
    description:
      'Suggest remembering a lasting fact or preference about the user. Only for things clearly useful later. Never for secrets, health, religion, sexuality, politics or other sensitive matters.',
    available: async (a) => {
      const s = await memorySettings(a.id);
      return !!(s.enabled && s.allowSuggestions);
    },
    async check(actor, p) {
      const why = memoryBlock(p.content, 'assistant');
      if (why) throw new AppError(422, 'sensitive_memory', why);
      if (!(await memorySettings(actor.id)).enabled) throw conflict('Memory is turned off.', 'memory_disabled');
    },
    summary: (p) => p.content,
    async execute(actor, p, actionId) {
      const m = await saveMemory(actor.id, p as { category: 'profile'; content: string }, 'assistant', actionId);
      return { recordId: String(m._id), message: 'Saved to your memory.' };
    },
  },
  send_email: {
    label: 'Send email',
    schema: v.emailDraft,
    external: true,
    description:
      'Send an email to someone on the user’s behalf. Show the full text in your reply first. To only prepare an email, use save_note with kind "draft".',
    available: async (a) => !!email.provider && !!(await User.exists({ _id: a.id, emailVerified: true })),
    async check(actor) {
      if (!email.provider) throw notConfigured('Email');
      if (!(await User.exists({ _id: actor.id, emailVerified: true })))
        throw new AppError(403, 'email_unverified', 'Verify your own email address before sending email.');
    },
    summary: (p) => `To ${p.to}: ${p.subject}`,
    async execute(actor, p, actionId) {
      const u = (await User.findById(actor.id).lean())!;
      await email.provider!.send({
        to: p.to,
        subject: p.subject,
        text: `${p.body}\n\n--\nSent by ${u.name} (${u.email}) through Personal Assistant`,
        replyTo: u.email,
        idempotencyKey: actionId,
      });
      return { message: `The email was handed to the mail server for ${p.to}.` };
    },
  },
};

/** Stores times as absolute instants, so the card shows exactly the moment that will be saved. */
function resolveDates(p: any, tz: string): any {
  if (Array.isArray(p)) return p.map((x) => resolveDates(x, tz));
  if (!p || typeof p !== 'object') return p;
  return Object.fromEntries(
    Object.entries(p)
      .filter(([, x]) => x !== undefined)
      .map(([k, x]) => [k, DATES.has(k) && typeof x === 'string' ? toDate(x, tz).toISOString() : resolveDates(x, tz)]),
  );
}
const stable = (x: any): any =>
  Array.isArray(x)
    ? x.map(stable)
    : x && typeof x === 'object'
      ? Object.fromEntries(
          Object.keys(x)
            .sort()
            .map((k) => [k, stable(x[k])]),
        )
      : x;
const hash = (type: string, p: Payload) =>
  createHash('sha256')
    .update(JSON.stringify([type, stable(p)]))
    .digest('hex');

async function prepare(actor: Actor, type: string, input: unknown) {
  const def = Object.hasOwn(ACTIONS, type) ? ACTIONS[type] : undefined;
  if (!def) throw new AppError(400, 'unknown_action', 'That action is not supported.');
  const payload = resolveDates(def.schema.strict().parse(input), actor.timezone) as Payload;
  if (type === 'create_reminder' && +new Date(payload.scheduledAt) < Date.now() - 60_000 && (payload.recurrence ?? 'none') === 'none')
    throw new AppError(
      422,
      'in_past',
      `That time (${DateTime.fromISO(payload.scheduledAt, { zone: actor.timezone }).toFormat('ff')}) has already passed.`,
    );
  if (type.endsWith('_event') && payload.startAt && payload.endAt && payload.endAt <= payload.startAt)
    throw new AppError(422, 'invalid_range', 'The event must end after it starts.');
  const found = (await def.check?.(actor, payload)) ?? null;
  // Only the fields being changed are kept, to show "before -> after" on the card.
  const before = found
    ? Object.fromEntries(['title', ...Object.keys(payload).filter((k) => k !== 'id')].map((k) => [k, found[k] ?? null]))
    : null;
  return { def, payload, before, summary: def.summary(payload, before).slice(0, 300), payloadHash: hash(type, payload) };
}

export function serializeAction(a: Record<string, any>) {
  const def = ACTIONS[a.actionType];
  const expired = a.approvalStatus === 'pending' && +a.expiresAt <= Date.now();
  const status: ActionStatus =
    a.approvalStatus === 'pending'
      ? expired
        ? 'expired'
        : 'pending_approval'
      : a.approvalStatus !== 'approved'
        ? a.approvalStatus
        : a.executionStatus === 'not_started'
          ? 'approved'
          : a.executionStatus;
  return {
    _id: String(a._id),
    actionType: a.actionType,
    label: def?.label ?? a.actionType,
    summary: a.summary,
    external: !!def?.external,
    destructive: !!def?.destructive,
    actionPayload: a.actionPayload,
    before: a.before,
    payloadHash: a.payloadHash,
    status,
    expiresAt: a.expiresAt,
    approvedAt: a.approvedAt,
    executedAt: a.executedAt,
    result: a.result,
    conversationId: a.conversationId && String(a.conversationId),
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
  };
}

/** Records what the AI wants to do. Nothing changes until the user approves it. */
export async function proposeAction(actor: Actor, type: string, input: unknown, ctx: { conversationId?: string; messageId?: string } = {}) {
  const { payload, before, summary, payloadHash } = await prepare(actor, type, input);
  const doc = await ActionRequest.create({
    ...ctx,
    userId: actor.id,
    actionType: type,
    actionPayload: payload,
    before,
    summary,
    payloadHash,
    idempotencyKey: randomUUID(),
    expiresAt: new Date(Date.now() + TTL_HOURS * 3600_000),
  });
  return serializeAction(doc.toObject());
}

const own = async (actor: Actor, actionId: string) => {
  const a = await ActionRequest.findOne({ _id: actionId, userId: actor.id }).lean();
  if (!a) throw notFound('Action');
  return a;
};
async function explainRefusal(actor: Actor, actionId: string): Promise<never> {
  const { status } = serializeAction(await own(actor, actionId));
  if (status === 'expired') {
    await ActionRequest.updateOne({ _id: actionId, approvalStatus: 'pending' }, { approvalStatus: 'expired' });
    throw new AppError(410, 'action_expired', 'This request has expired. Ask the assistant to prepare it again.');
  }
  if (status === 'pending_approval')
    throw conflict('This action changed since you saw it. Review it again before approving.', 'payload_changed');
  throw conflict(`This action is already ${status}.`, 'action_not_pending');
}

/**
 * Approves and runs one action. The pending -> approved step is a single atomic update that matches the
 * owner, the expiry and the exact payload the user saw, so a double click or replay can win only once.
 */
export async function approveAction(actor: Actor, actionId: string, seenHash: string, edited?: Payload) {
  const current = await own(actor, actionId);
  if (current.approvalStatus !== 'pending' || +current.expiresAt <= Date.now() || current.payloadHash !== seenHash)
    return explainRefusal(actor, actionId);
  const input = edited ? { ...edited, ...(current.actionPayload.id ? { id: current.actionPayload.id } : {}) } : current.actionPayload;
  const next = await prepare(actor, current.actionType, input);
  const claimed = await ActionRequest.findOneAndUpdate(
    { _id: actionId, userId: actor.id, approvalStatus: 'pending', payloadHash: seenHash, expiresAt: { $gt: new Date() } },
    {
      approvalStatus: 'approved',
      executionStatus: 'executing',
      approvedAt: new Date(),
      actionPayload: next.payload,
      payloadHash: next.payloadHash,
      summary: next.summary,
    },
    { returnDocument: 'after' },
  );
  if (!claimed) return explainRefusal(actor, actionId);

  let outcome: Payload;
  try {
    outcome = { executionStatus: 'completed', result: await next.def.execute(actor, next.payload, claimed.idempotencyKey) };
  } catch (e) {
    log.error('action_failed', { actionId, type: current.actionType, ...errInfo(e) });
    outcome = {
      executionStatus: 'failed',
      result: {
        error:
          e instanceof AppError
            ? e.message
            : next.def.external
              ? 'Delivery failed, or its outcome is unknown. Check before trying again.'
              : 'Something went wrong while running this action.',
      },
    };
  }
  const done = await ActionRequest.findOneAndUpdate(
    { _id: actionId },
    { ...outcome, executedAt: new Date() },
    { returnDocument: 'after' },
  ).lean();
  const ok = outcome.executionStatus === 'completed';
  await record(actor.id, ok ? 'action_completed' : 'action_failed', `${next.def.label}: ${next.summary}${ok ? '' : ' (failed)'}`);
  return serializeAction(done!);
}

export async function closeAction(actor: Actor, actionId: string, to: 'rejected' | 'cancelled') {
  const doc = await ActionRequest.findOneAndUpdate(
    { _id: actionId, userId: actor.id, approvalStatus: 'pending', expiresAt: { $gt: new Date() } },
    { approvalStatus: to },
    { returnDocument: 'after' },
  ).lean();
  if (!doc) return explainRefusal(actor, actionId);
  await record(actor.id, `action_${to}`, `${ACTIONS[doc.actionType]?.label ?? doc.actionType}: ${doc.summary}`);
  return serializeAction(doc);
}
