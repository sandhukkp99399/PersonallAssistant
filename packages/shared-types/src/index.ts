import type { z } from 'zod';
import type * as v from '@pa/shared-validation';

type Stored = { _id: string; createdAt: string; updatedAt: string };
type Filled<T> = { [K in keyof T]-?: Exclude<T[K], undefined> };

export type Priority = (typeof v.PRIORITIES)[number];
export type AssistantMode = (typeof v.ASSISTANT_MODES)[number];
export type MemoryCategory = (typeof v.MEMORY_CATEGORIES)[number];
export type Recurrence = (typeof v.RECURRENCES)[number];
export type Preferences = z.infer<typeof v.preferencesSchema>;

export interface User extends Stored {
  name: string;
  email: string;
  emailVerified: boolean;
  profileImage: string | null;
  preferredLanguage: string;
  timezone: string;
  preferences: Preferences;
}
export interface AuthResult {
  user: User;
  accessToken: string;
  /** Returned only to native clients; browsers receive it as an httpOnly cookie. */
  refreshToken?: string;
}
export interface DeviceSession {
  _id: string;
  device: string;
  ip: string;
  lastUsedAt: string;
  createdAt: string;
  current: boolean;
}

export type Task = Stored & Filled<z.infer<typeof v.taskCreate>> & { completedAt: string | null };
export type Reminder = Stored &
  Filled<z.infer<typeof v.reminderCreate>> & {
    timezone: string;
    nextRunAt: string | null;
    lastFiredAt: string | null;
    notificationStatus: 'scheduled' | 'fired' | 'completed';
    deliveryStatus: 'pending' | 'delivered' | 'failed' | 'muted';
  };
export type CalendarEvent = Stored & Filled<z.infer<typeof v.eventCreate>> & { timezone: string };
export type Goal = Stored & Filled<z.infer<typeof v.goalCreate>>;
export type Note = Stored & Filled<z.infer<typeof v.noteCreate>>;
export type Memory = Stored & { category: MemoryCategory; content: string; source: 'user' | 'assistant'; consentStatus: 'approved' };

export interface FileMeta extends Stored {
  name: string;
  mimeType: string;
  size: number;
  textStatus: 'extracted' | 'none' | 'failed';
}

export type ActionStatus = 'pending_approval' | 'approved' | 'executing' | 'completed' | 'rejected' | 'failed' | 'expired' | 'cancelled';
export interface ActionRequest extends Stored {
  actionType: string;
  label: string;
  summary: string;
  external: boolean;
  destructive: boolean;
  actionPayload: Record<string, unknown>;
  before: Record<string, unknown> | null;
  payloadHash: string;
  status: ActionStatus;
  expiresAt: string;
  approvedAt: string | null;
  executedAt: string | null;
  result: { recordId?: string; message?: string; error?: string } | null;
  conversationId: string | null;
}

export interface SearchResult {
  title: string;
  url: string;
  source: string;
  snippet: string;
  publishedAt: string | null;
}
export interface SearchResponse {
  id: string;
  query: string;
  category: string;
  page: number;
  provider: string;
  cached: boolean;
  hasMore: boolean;
  results: SearchResult[];
}

export interface Conversation extends Stored {
  title: string;
  mode: AssistantMode;
  status: 'active' | 'archived';
  pinned: boolean;
}
export interface Message {
  _id: string;
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  attachments: FileMeta[];
  metadata: { status?: 'complete' | 'stopped' | 'error'; error?: string; tools?: string[]; sources?: SearchResult[]; inputMethod?: string };
  actions: ActionRequest[];
  createdAt: string;
}
export interface AppNotification {
  _id: string;
  type: string;
  title: string;
  message: string;
  link: string;
  readAt: string | null;
  createdAt: string;
}

export type ChatEvent =
  | { type: 'start'; conversation: Conversation; userMessageId: string }
  | { type: 'text'; text: string }
  | { type: 'tool'; name: string; state: 'running' | 'done' | 'failed' }
  | { type: 'action'; action: ActionRequest }
  | { type: 'done'; message: Message }
  | { type: 'error'; code: string; message: string };

export interface Capabilities {
  ai: { available: boolean; provider: string | null; model: string | null };
  search: { available: boolean; provider: string | null };
  stt: { available: boolean };
  tts: { available: boolean; voices: string[] };
  semanticMemory: { available: boolean };
  email: { available: boolean };
}
export interface DashboardData {
  todayTasks: Task[];
  overdueCount: number;
  reminders: Reminder[];
  events: CalendarEvent[];
  goals: Goal[];
  conversations: Conversation[];
  pendingActions: number;
  stats: { completedToday: number; completedThisWeek: number; openTasks: number; daily: { date: string; completed: number }[] };
}
export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
}
export interface ApiErrorBody {
  error: { code: string; message: string; fields?: Record<string, string>; requestId?: string };
}
