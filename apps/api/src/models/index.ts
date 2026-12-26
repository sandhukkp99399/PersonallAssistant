import mongoose, { Schema, Types } from 'mongoose';
import * as v from '@pa/shared-validation';

mongoose.set('strictQuery', 'throw');

const str = (d = '') => ({ type: String, default: d });
const owner = { type: Schema.Types.ObjectId, ref: 'User', required: true } as const;
const date = { type: Date, default: null } as const;
const ts = { timestamps: true, versionKey: false } as const;
const bool = (d: boolean) => ({ type: Boolean, default: d });
/** Links a record to the approved action that made it; unique, so one approval can never create two. */
const sourceAction = { type: String } as const;
const uniqueAction = [{ sourceActionId: 1 }, { unique: true, partialFilterExpression: { sourceActionId: { $type: 'string' } } }] as const;

const userSchema = new Schema(
  {
    name: { type: String, required: true },
    email: { type: String, required: true, unique: true },
    passwordHash: { type: String, required: true, select: false },
    profileImage: { type: Schema.Types.ObjectId, default: null },
    preferredLanguage: str('English'),
    timezone: str('UTC'),
    accountStatus: { type: String, enum: ['active', 'suspended'], default: 'active' },
    emailVerified: bool(false),
    preferences: {
      theme: str('system'),
      responseStyle: str('balanced'),
      customInstructions: str(),
      reduceMotion: bool(false),
      largeText: bool(false),
      notifications: {
        inApp: bool(true),
        email: bool(true),
        browser: bool(false),
        tasks: bool(true),
        events: bool(true),
        goals: bool(true),
        reminders: bool(true),
      },
      voice: { voice: str('alloy'), autoSpeak: bool(false), speed: { type: Number, default: 1 } },
      memory: { enabled: bool(true), allowSuggestions: bool(true) },
    },
  },
  {
    ...ts,
    // A freshly created document still holds the hash in memory; no response may ever carry it.
    toJSON: {
      transform: (_doc, ret: Record<string, unknown>) => {
        delete ret.passwordHash;
        return ret;
      },
    },
  },
);
export const User = mongoose.model('User', userSchema);
export type UserDoc = InstanceType<typeof User>;
export type Id = string | Types.ObjectId;

const session = new Schema(
  {
    userId: owner,
    tokenHash: { type: String, required: true, unique: true },
    previousHash: { type: String, index: true },
    rotatedAt: date,
    device: str(),
    ip: str(),
    client: { type: String, enum: ['web', 'mobile'], default: 'web' },
    pushToken: { type: String },
    pushPlatform: { type: String },
    lastUsedAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, required: true, expires: 0 },
  },
  ts,
);
session.index({ userId: 1 });
export const Session = mongoose.model('Session', session);

const oneTimeToken = new Schema(
  {
    userId: owner,
    purpose: { type: String, enum: ['verify', 'reset'], required: true },
    tokenHash: { type: String, required: true, unique: true },
    expiresAt: { type: Date, required: true, expires: 0 },
  },
  ts,
);
export const OneTimeToken = mongoose.model('OneTimeToken', oneTimeToken);

const conversation = new Schema(
  {
    userId: owner,
    title: str('New conversation'),
    mode: { type: String, enum: v.ASSISTANT_MODES, default: 'general' },
    status: { type: String, enum: ['active', 'archived'], default: 'active' },
    pinned: bool(false),
  },
  ts,
);
conversation.index({ userId: 1, pinned: -1, updatedAt: -1 });
export const Conversation = mongoose.model('Conversation', conversation);

const message = new Schema(
  {
    conversationId: { type: Schema.Types.ObjectId, required: true },
    userId: owner,
    role: { type: String, enum: ['user', 'assistant'], required: true },
    content: str(),
    attachments: { type: [Schema.Types.ObjectId], default: [] },
    metadata: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
);
message.index({ conversationId: 1, createdAt: 1 });
message.index({ userId: 1, createdAt: -1 });
export const Message = mongoose.model('Message', message);

const memory = new Schema(
  {
    userId: owner,
    category: { type: String, enum: v.MEMORY_CATEGORIES, required: true },
    content: { type: String, required: true },
    source: { type: String, enum: ['user', 'assistant'], default: 'user' },
    consentStatus: { type: String, enum: ['approved'], default: 'approved' },
    embeddingReference: { type: Schema.Types.ObjectId, default: null },
    sourceActionId: sourceAction,
  },
  ts,
);
memory.index({ userId: 1, updatedAt: -1 });
memory.index(...uniqueAction);
export const Memory = mongoose.model('Memory', memory);
export const MemoryEmbedding = mongoose.model(
  'MemoryEmbedding',
  new Schema({ userId: { ...owner, index: true }, model: String, vector: [Number] }, { ...ts, suppressReservedKeysWarning: true }),
);

const task = new Schema(
  {
    userId: owner,
    title: { type: String, required: true },
    description: str(),
    priority: { type: String, enum: v.PRIORITIES, default: 'medium' },
    status: { type: String, enum: v.TASK_STATUSES, default: 'pending' },
    dueDate: date,
    category: str(),
    goalId: { type: Schema.Types.ObjectId, default: null },
    completedAt: date,
    sourceActionId: sourceAction,
  },
  ts,
);
task.index({ userId: 1, status: 1, dueDate: 1 });
task.index({ status: 1, dueDate: 1 });
task.index(...uniqueAction);
export const Task = mongoose.model('Task', task);

const reminder = new Schema(
  {
    userId: owner,
    title: { type: String, required: true },
    description: str(),
    scheduledAt: { type: Date, required: true },
    timezone: { type: String, required: true },
    recurrence: { type: String, enum: v.RECURRENCES, default: 'none' },
    nextRunAt: date,
    lastFiredAt: date,
    notificationStatus: { type: String, enum: ['scheduled', 'fired', 'completed'], default: 'scheduled' },
    deliveryStatus: { type: String, enum: ['pending', 'delivered', 'failed', 'muted'], default: 'pending' },
    sourceActionId: sourceAction,
  },
  ts,
);
reminder.index({ userId: 1, nextRunAt: 1 });
reminder.index({ notificationStatus: 1, nextRunAt: 1 });
reminder.index(...uniqueAction);
export const Reminder = mongoose.model('Reminder', reminder);

const event = new Schema(
  {
    userId: owner,
    title: { type: String, required: true },
    description: str(),
    startAt: { type: Date, required: true },
    endAt: { type: Date, required: true },
    timezone: { type: String, required: true },
    location: str(),
    sourceActionId: sourceAction,
  },
  ts,
);
event.index({ userId: 1, startAt: 1 });
event.index({ startAt: 1 });
event.index(...uniqueAction);
export const CalendarEvent = mongoose.model('CalendarEvent', event);

const goal = new Schema(
  {
    userId: owner,
    title: { type: String, required: true },
    description: str(),
    targetDate: date,
    progress: { type: Number, default: 0, min: 0, max: 100 },
    milestones: { type: [new Schema({ title: String, done: bool(false) }, { _id: false })], default: [] },
    status: { type: String, enum: v.GOAL_STATUSES, default: 'active' },
    sourceActionId: sourceAction,
  },
  ts,
);
goal.index({ userId: 1, status: 1 });
goal.index({ status: 1, targetDate: 1 });
goal.index(...uniqueAction);
export const Goal = mongoose.model('Goal', goal);

const note = new Schema(
  {
    userId: owner,
    title: { type: String, required: true },
    content: str(),
    kind: { type: String, enum: v.NOTE_KINDS, default: 'note' },
    url: { type: String, default: null },
    tags: { type: [String], default: [] },
    sourceActionId: sourceAction,
  },
  ts,
);
note.index({ userId: 1, updatedAt: -1 });
note.index(...uniqueAction);
export const Note = mongoose.model('Note', note);

const action = new Schema(
  {
    userId: owner,
    conversationId: { type: Schema.Types.ObjectId, default: null },
    messageId: { type: Schema.Types.ObjectId, default: null, index: true },
    actionType: { type: String, required: true },
    summary: str(),
    actionPayload: { type: Schema.Types.Mixed, required: true },
    before: { type: Schema.Types.Mixed, default: null },
    payloadHash: { type: String, required: true },
    approvalStatus: { type: String, enum: ['pending', 'approved', 'rejected', 'expired', 'cancelled'], default: 'pending' },
    executionStatus: { type: String, enum: ['not_started', 'executing', 'completed', 'failed'], default: 'not_started' },
    idempotencyKey: { type: String, required: true, unique: true },
    expiresAt: { type: Date, required: true },
    approvedAt: date,
    executedAt: date,
    result: { type: Schema.Types.Mixed, default: null },
  },
  ts,
);
action.index({ userId: 1, approvalStatus: 1, createdAt: -1 });
action.index({ approvalStatus: 1, expiresAt: 1 });
export const ActionRequest = mongoose.model('ActionRequest', action);

const notification = new Schema(
  {
    userId: owner,
    type: { type: String, required: true },
    title: str(),
    message: str(),
    link: str(),
    deliveryChannel: { type: String, enum: ['in_app', 'email'], required: true },
    dedupeKey: { type: String, required: true, unique: true },
    scheduledAt: { type: Date, default: Date.now },
    deliveredAt: date,
    readAt: date,
    status: { type: String, enum: ['queued', 'sending', 'delivered', 'failed'], default: 'queued' },
    attempts: { type: Number, default: 0 },
    nextAttemptAt: { type: Date, default: Date.now },
    reminderId: { type: Schema.Types.ObjectId, default: null },
  },
  ts,
);
notification.index({ userId: 1, deliveryChannel: 1, createdAt: -1 });
notification.index({ deliveryChannel: 1, status: 1, nextAttemptAt: 1 });
export const Notification = mongoose.model('Notification', notification);

const file = new Schema(
  {
    userId: owner,
    name: String,
    mimeType: String,
    size: Number,
    storageKey: { type: String, required: true },
    extractedText: { type: String, default: '', select: false },
    textStatus: { type: String, enum: ['extracted', 'none', 'failed'], default: 'none' },
  },
  ts,
);
file.index({ userId: 1, createdAt: -1 });
export const FileMeta = mongoose.model('File', file);

const activity = new Schema(
  { userId: owner, type: String, summary: String },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
);
activity.index({ userId: 1, createdAt: -1 });
export const ActivityLog = mongoose.model('ActivityLog', activity);

const usage = new Schema(
  { userId: { ...owner, index: true }, provider: String, model: String, purpose: String, inputTokens: Number, outputTokens: Number },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false, suppressReservedKeysWarning: true },
);
export const AiUsage = mongoose.model('AiUsage', usage);

const history = new Schema(
  { userId: owner, query: String, category: String, page: Number, provider: String, results: { type: [Schema.Types.Mixed], default: [] } },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
);
history.index({ userId: 1, createdAt: -1 });
export const SearchHistory = mongoose.model('SearchHistory', history);

/** Shared counters and short-lived cache when Redis is not configured. */
export const KeyValue = mongoose.model(
  'KeyValue',
  new Schema({ _id: String, count: Number, value: Schema.Types.Mixed, expiresAt: { type: Date, expires: 0 } }, { versionKey: false }),
);

/** Every collection holding personal records. Export and account deletion both walk this list. */
export const OWNED = {
  sessions: Session,
  oneTimeTokens: OneTimeToken,
  conversations: Conversation,
  messages: Message,
  memories: Memory,
  memoryEmbeddings: MemoryEmbedding,
  tasks: Task,
  reminders: Reminder,
  events: CalendarEvent,
  goals: Goal,
  notes: Note,
  actions: ActionRequest,
  notifications: Notification,
  files: FileMeta,
  activity: ActivityLog,
  aiUsage: AiUsage,
  searchHistory: SearchHistory,
} as unknown as Record<string, mongoose.Model<any>>;

export const oid = (id: string) => new Types.ObjectId(id);
