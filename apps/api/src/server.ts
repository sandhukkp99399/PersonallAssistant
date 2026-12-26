import mongoose from 'mongoose';
import { providers } from './ai';
import { createApp } from './app';
import { env } from './config/env';
import { email } from './integrations/email';
import { search } from './integrations/search';
import { startScheduler } from './jobs/scheduler';
import { redis } from './services/kv';
import { errInfo, log } from './utils/logger';

try {
  await mongoose.connect(env.MONGODB_URI, { serverSelectionTimeoutMS: 8000 });
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
} catch (e) {
  log.error('database_connection_failed', errInfo(e));
  process.exit(1);
}
const stopScheduler = env.RUN_WORKER ? startScheduler() : async () => {};
const server = createApp().listen(env.PORT, (err?: Error) => {
  if (err) {
    log.error('listen_failed', errInfo(err));
    process.exit(1);
  }
  log.info('server_started', {
    port: env.PORT,
    worker: env.RUN_WORKER,
    redis: !!redis,
    ai: providers.text?.model ?? 'not configured',
    search: search.provider?.name ?? 'not configured',
    voiceInput: !!providers.stt,
    voiceOutput: !!providers.tts,
    email: email.provider?.name ?? 'not configured',
  });
});

async function shutdown() {
  log.info('server_stopping');
  setTimeout(() => process.exit(1), 10_000).unref();
  server.close();
  await stopScheduler();
  server.closeAllConnections();
  await mongoose.disconnect();
  redis?.disconnect();
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
