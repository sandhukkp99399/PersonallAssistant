import { z } from 'zod';

/** ISO date-time. Values without an offset are read in the user's configured time zone by the API. */
const ISO = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;
export const dateTime = z
  .string()
  .regex(ISO, 'Use an ISO date-time such as 2026-01-31T18:00')
  .refine((v) => !Number.isNaN(Date.parse(v)), 'Not a real date');

export const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');
const text = (max: number) => z.string().trim().max(max);
const required = (max: number, label: string) => z.string().trim().min(1, `${label} is required`).max(max);

export const timezone = z.string().refine((tz) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}, 'Unknown time zone');

/* ---------- enums ---------- */
export const PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
export const TASK_STATUSES = ['pending', 'in_progress', 'completed', 'archived'] as const;
export const RECURRENCES = ['none', 'daily', 'weekdays', 'weekly', 'monthly'] as const;
export const GOAL_STATUSES = ['active', 'paused', 'completed', 'abandoned'] as const;
export const MEMORY_CATEGORIES = ['profile', 'interest', 'goal', 'context'] as const;
export const NOTE_KINDS = ['note', 'draft', 'plan', 'resource'] as const;
export const ASSISTANT_MODES = ['general', 'study', 'career', 'writing', 'planning'] as const;
export const RESPONSE_STYLES = ['balanced', 'concise', 'detailed', 'friendly', 'formal'] as const;

/* ---------- auth ---------- */
export const email = z.string().trim().toLowerCase().max(254).pipe(z.email('Enter a valid email address'));
// bcrypt reads only the first 72 bytes, so longer passwords are refused rather than silently cut.
export const password = z
  .string()
  .min(10, 'Use at least 10 characters')
  .refine((v) => new TextEncoder().encode(v).length <= 72, 'Use at most 72 bytes');
export const registerSchema = z.object({
  name: required(80, 'Name'),
  email,
  password,
  timezone: timezone.optional(),
});
export const loginSchema = z.object({ email, password: z.string().min(1, 'Password is required').max(200) });
export const forgotPasswordSchema = z.object({ email });
export const tokenSchema = z.object({ token: z.string().min(20).max(200) });
export const resetPasswordSchema = tokenSchema.extend({ password });
export const changePasswordSchema = z.object({ currentPassword: z.string().min(1).max(200), newPassword: password });
export const deleteAccountSchema = z.object({ password: z.string().min(1).max(200) });

/* ---------- profile ---------- */
export const preferencesSchema = z.object({
  theme: z.enum(['system', 'light', 'dark']),
  responseStyle: z.enum(RESPONSE_STYLES),
  customInstructions: text(1000),
  reduceMotion: z.boolean(),
  largeText: z.boolean(),
  notifications: z.object({
    inApp: z.boolean(),
    email: z.boolean(),
    browser: z.boolean(),
    tasks: z.boolean(),
    events: z.boolean(),
    goals: z.boolean(),
    reminders: z.boolean(),
  }),
  voice: z.object({ voice: text(40), autoSpeak: z.boolean(), speed: z.number().min(0.5).max(2) }),
  memory: z.object({ enabled: z.boolean(), allowSuggestions: z.boolean() }),
});
export const updateProfileSchema = z
  .object({
    name: required(80, 'Name'),
    preferredLanguage: text(40),
    timezone,
    profileImage: z.union([objectId, z.null()]),
    preferences: preferencesSchema
      .extend({
        notifications: preferencesSchema.shape.notifications.partial(),
        voice: preferencesSchema.shape.voice.partial(),
      })
      .omit({ memory: true })
      .partial(),
  })
  .partial();
export const memorySettingsSchema = preferencesSchema.shape.memory.partial();

/* ---------- productivity ---------- */
export const taskCreate = z.object({
  title: required(200, 'Title'),
  description: text(4000).optional(),
  priority: z.enum(PRIORITIES).optional(),
  status: z.enum(TASK_STATUSES).optional(),
  dueDate: dateTime.nullish(),
  category: text(60).optional(),
  goalId: objectId.nullish(),
});
export const taskUpdate = taskCreate.partial();

export const reminderCreate = z.object({
  title: required(200, 'Title'),
  description: text(2000).optional(),
  scheduledAt: dateTime,
  recurrence: z.enum(RECURRENCES).optional(),
});
export const reminderUpdate = reminderCreate.partial();
export const snoozeSchema = z.object({ minutes: z.number().int().min(1).max(10080) });

const eventFields = z.object({
  title: required(200, 'Title'),
  description: text(4000).optional(),
  startAt: dateTime,
  endAt: dateTime,
  location: text(200).optional(),
});
export const eventCreate = eventFields;
export const eventUpdate = eventFields.partial();

export const milestone = z.object({ title: required(200, 'Milestone'), done: z.boolean().default(false) });
export const goalCreate = z.object({
  title: required(200, 'Title'),
  description: text(4000).optional(),
  targetDate: dateTime.nullish(),
  progress: z.number().int().min(0).max(100).optional(),
  milestones: z.array(milestone).max(30).optional(),
  status: z.enum(GOAL_STATUSES).optional(),
});
export const goalUpdate = goalCreate.partial();

export const httpUrl = z
  .string()
  .max(2000)
  .refine((v) => /^https?:\/\//i.test(v) && URL.canParse(v), 'Enter an http(s) link');
export const noteCreate = z.object({
  title: required(200, 'Title'),
  content: text(50_000).optional(),
  kind: z.enum(NOTE_KINDS).optional(),
  url: httpUrl.nullish(),
  tags: z.array(required(40, 'Tag')).max(10).optional(),
});
export const noteUpdate = noteCreate.partial();

export const memoryCreate = z.object({ category: z.enum(MEMORY_CATEGORIES), content: required(500, 'Memory') });
export const memoryUpdate = memoryCreate.partial();

export const emailDraft = z.object({ to: email, subject: required(200, 'Subject'), body: required(20_000, 'Message') });
export const planCreate = z.object({
  title: required(200, 'Title'),
  description: text(4000).optional(),
  targetDate: dateTime.nullish(),
  tasks: z
    .array(taskCreate.omit({ goalId: true, status: true }))
    .min(1)
    .max(20),
});

/* ---------- assistant ---------- */
export const chatSchema = z
  .object({
    conversationId: objectId.optional(),
    content: text(20_000).default(''),
    attachments: z.array(objectId).max(5).default([]),
    mode: z.enum(ASSISTANT_MODES).optional(),
    inputMethod: z.enum(['text', 'voice']).default('text'),
    regenerate: z.boolean().default(false),
  })
  .refine((v) => v.regenerate || v.content || v.attachments.length, 'Write a message or attach a file')
  .refine((v) => !v.regenerate || v.conversationId, 'conversationId is required to regenerate');
export const conversationCreate = z.object({
  title: required(120, 'Title').optional(),
  mode: z.enum(ASSISTANT_MODES).optional(),
});
export const conversationUpdate = z
  .object({ title: required(120, 'Title'), status: z.enum(['active', 'archived']), pinned: z.boolean(), mode: z.enum(ASSISTANT_MODES) })
  .partial();
export const speechSchema = z.object({ text: required(4000, 'Text') });

export const approveSchema = z.object({
  /** Hash of the payload the user was shown. Approval is refused if the stored payload differs. */
  payloadHash: z.string().length(64),
  /** The user's edited version, if they changed anything on the card. */
  payload: z.record(z.string(), z.unknown()).optional(),
});

export const SEARCH_CATEGORIES = ['web', 'news'] as const;
export const searchQuery = z.object({
  q: required(300, 'Search'),
  category: z.enum(SEARCH_CATEGORIES).default('web'),
  page: z.coerce.number().int().min(1).max(5).default(1),
});
export const pushTokenSchema = z.object({ token: z.string().min(10).max(500), platform: z.enum(['ios', 'android']) });
export const pageQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  q: text(200).optional(),
});
