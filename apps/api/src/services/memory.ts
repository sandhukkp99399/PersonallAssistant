import type { MemoryCategory } from '@pa/shared-types';
import * as v from '@pa/shared-validation';
import { providers } from '../ai';
import { Memory, MemoryEmbedding, User } from '../models';
import { AppError, notFound } from '../utils/errors';
import { errInfo, log } from '../utils/logger';
import { escapeRegex } from './records';

const luhn = (digits: string) => {
  let sum = 0;
  [...digits].reverse().forEach((d, i) => {
    const n = Number(d) * (i % 2 ? 2 : 1);
    sum += n > 9 ? n - 9 : n;
  });
  return sum % 10 === 0;
};
const SECRETS =
  /\b(pass(word|code|phrase)|pin (code|number)|cvv|secret key|api[ _-]?key|private key|otp|social security|ssn|aadhaar|passport n\w*|bank account|account number|iban)\b|\bsk-[\w-]{12,}|\b\d{3}-\d{2}-\d{4}\b/i;
const SENSITIVE =
  /\b(diagnos\w+|disease|cancer|hiv|depress\w+|anxiety|bipolar|medication|prescri\w+|therap(y|ist)|pregnan\w+|abortion|disabilit\w+|religio\w+|muslim|christian|hindu|sikh|jewish|atheist|gay|lesbian|bisexual|transgender|sexual\w*|political party|votes? for|immigration status|undocumented|criminal record|arrested)\b/i;

/** Returns why this must not become ordinary personalization memory, or null if it may. */
export function memoryBlock(content: string, source: 'user' | 'assistant'): string | null {
  const cards = content.match(/\b(?:\d[ -]?){13,19}\b/g) ?? [];
  if (SECRETS.test(content) || cards.some((c) => luhn(c.replace(/\D/g, ''))))
    return 'This looks like a password, ID or account number. Those are never stored in memory.';
  if (source === 'assistant' && SENSITIVE.test(content))
    return 'This looks like sensitive personal information, so the assistant cannot save it as a memory. You can add it yourself on the Memory page.';
  return null;
}
function guard(content: string, source: 'user' | 'assistant') {
  const why = memoryBlock(content, source);
  if (why) throw new AppError(422, 'sensitive_memory', why, { content: why });
}

export async function memorySettings(userId: string) {
  const u = await User.findById(userId).select('preferences.memory').lean();
  if (!u) throw notFound('User');
  return u.preferences!.memory!;
}

/** Best effort: without an embedding the memory is still found by keywords and recency. */
async function embed(memoryId: unknown, userId: string, content: string) {
  if (!providers.embeddings) return;
  try {
    const [vector] = await providers.embeddings.embed([content]);
    const doc = await MemoryEmbedding.create({ userId, model: providers.embeddings.model, vector });
    const before = await Memory.findOneAndUpdate({ _id: memoryId, userId }, { embeddingReference: doc._id }, { timestamps: false });
    if (!before) await MemoryEmbedding.deleteOne({ _id: doc._id });
    else if (before.embeddingReference) await MemoryEmbedding.deleteOne({ _id: before.embeddingReference });
  } catch (e) {
    log.warn('memory_embedding_failed', errInfo(e));
  }
}

export async function saveMemory(
  userId: string,
  input: { category: MemoryCategory; content: string },
  source: 'user' | 'assistant',
  sourceActionId?: string,
) {
  if (!(await memorySettings(userId)).enabled)
    throw new AppError(409, 'memory_disabled', 'Memory is turned off. Turn it on to save memories.');
  guard(input.content, source);
  const existing = await Memory.findOne({
    userId,
    $or: [{ content: { $regex: `^${escapeRegex(input.content)}$`, $options: 'i' } }, ...(sourceActionId ? [{ sourceActionId }] : [])],
  }).lean();
  if (existing) return existing;
  const doc = await Memory.create({ ...input, userId, source, ...(sourceActionId && { sourceActionId }) });
  await embed(doc._id, userId, input.content);
  return doc.toObject();
}
export async function updateMemory(userId: string, id: string, input: { category?: MemoryCategory; content?: string }) {
  if (input.content) guard(input.content, 'user');
  const doc = await Memory.findOneAndUpdate({ _id: v.objectId.parse(id), userId }, { $set: input }, { returnDocument: 'after' }).lean();
  if (!doc) throw notFound('Memory');
  if (input.content) await embed(doc._id, userId, input.content);
  return doc;
}
export async function deleteMemory(userId: string, id: string) {
  const doc = await Memory.findOneAndDelete({ _id: v.objectId.parse(id), userId });
  if (!doc) throw notFound('Memory');
  if (doc.embeddingReference) await MemoryEmbedding.deleteOne({ _id: doc.embeddingReference, userId });
}
export async function clearMemory(userId: string) {
  const [{ deletedCount }] = await Promise.all([Memory.deleteMany({ userId }), MemoryEmbedding.deleteMany({ userId })]);
  return deletedCount;
}

const STOP = new Set(
  'a an and are as at be but by can did do for from has have how i in is it me my of on or our please that the this to was we what when where which who will with you your'.split(
    ' ',
  ),
);
const words = (s: string) =>
  new Set(
    (s.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? [])
      .filter((w) => !STOP.has(w))
      .map((w) => (w.length > 4 ? w.replace(/(ing|ed|es|s)$/, '') : w)),
  );
const cosine = (a: number[], b: number[]) => {
  let dot = 0,
    na = 0,
    nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i]! * b[i]!;
    na += a[i]! ** 2;
    nb += b[i]! ** 2;
  }
  return dot / (Math.sqrt(na * nb) || 1);
};

/** Hybrid ranking: keyword overlap + embedding similarity + recency, always within one owner. */
export async function recallMemories(userId: string, query: string, limit = 8) {
  if (!(await memorySettings(userId)).enabled) return [];
  const all = await Memory.find({ userId }).sort({ updatedAt: -1 }).limit(500).lean();
  if (!all.length) return [];
  const wanted = words(query);
  const vectors = new Map<string, number[]>();
  let queryVector: number[] | undefined;
  if (providers.embeddings && query.trim()) {
    try {
      [queryVector] = await providers.embeddings.embed([query.slice(0, 4000)]);
      for (const e of await MemoryEmbedding.find({ userId, model: providers.embeddings.model }).lean())
        vectors.set(String(e._id), e.vector);
    } catch (e) {
      log.warn('memory_embedding_failed', errInfo(e));
    }
  }
  return (
    all
      .map((m) => {
        const has = words(m.content);
        const overlap = wanted.size ? [...wanted].filter((w) => has.has(w)).length / Math.min(wanted.size, 6) : 0;
        const vec = vectors.get(String(m.embeddingReference));
        const semantic = queryVector && vec ? Math.max(0, cosine(queryVector, vec)) : 0;
        const recency = Math.exp(-(Date.now() - +m.updatedAt) / (90 * 864e5));
        const relevance = Math.max(overlap, semantic);
        return { m, relevance, score: relevance + 0.15 * recency };
      })
      // Profile facts (name, preferences) always help; other memories must relate to the request.
      .filter((x) => x.m.category === 'profile' || x.relevance > (queryVector ? 0.25 : 0))
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map((x) => x.m)
  );
}
