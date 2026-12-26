import { Redis } from 'ioredis';
import { env } from '../config/env';
import { KeyValue } from '../models';
import { errInfo, log } from '../utils/logger';

/** Counters and cache: Redis when REDIS_URL is set, otherwise MongoDB. Both work across API instances. */
export const redis = env.REDIS_URL ? new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 }) : null;
redis?.on('error', (e) => log.error('redis_error', errInfo(e)));

/** Counts a hit in a fixed window and returns the running total. */
export async function hit(key: string, windowSeconds: number): Promise<number> {
  const slot = `${key}:${Math.floor(Date.now() / 1000 / windowSeconds)}`;
  if (redis) {
    const res = await redis.multi().incr(slot).expire(slot, windowSeconds).exec();
    return Number(res![0]![1]);
  }
  const doc = await KeyValue.findOneAndUpdate(
    { _id: slot },
    { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date(Date.now() + windowSeconds * 1000) } },
    { upsert: true, returnDocument: 'after' },
  );
  return doc!.count!;
}

export async function cacheGet<T>(key: string): Promise<T | null> {
  if (redis) {
    const raw = await redis.get(key);
    return raw ? (JSON.parse(raw) as T) : null;
  }
  const doc = await KeyValue.findOne({ _id: key, expiresAt: { $gt: new Date() } }).lean();
  return (doc?.value as T) ?? null;
}
export async function cacheSet(key: string, value: unknown, seconds: number) {
  if (redis) await redis.set(key, JSON.stringify(value), 'EX', seconds);
  else await KeyValue.updateOne({ _id: key }, { value, expiresAt: new Date(Date.now() + seconds * 1000) }, { upsert: true });
}
