import { existsSync } from 'node:fs';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import mongoose from 'mongoose';
import { API_ROOT, env } from './config/env';
import { errorHandler, rateLimit, requestId, requireAuth } from './middleware';
import { assistantRouter, voiceRouter } from './routes/assistant';
import { authRouter } from './routes/auth';
import { workspace } from './routes/workspace';
import { notFound } from './utils/errors';

export function createApp() {
  const app = express();
  app.set('trust proxy', env.TRUST_PROXY);
  app.use(requestId);
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          imgSrc: ["'self'", 'data:', 'blob:'],
          mediaSrc: ["'self'", 'blob:'],
          upgradeInsecureRequests: env.WEB_APP_URL.startsWith('https:') ? [] : null,
        },
      },
    }),
  );
  app.use(cors({ origin: env.WEB_APP_URL, credentials: true }));
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  app.get('/health', (_req, res) => {
    const db = mongoose.connection.readyState === 1;
    res.status(db ? 200 : 503).json({ status: db ? 'ok' : 'degraded', database: db ? 'connected' : 'disconnected' });
  });

  const api = express.Router();
  api.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  api.use('/auth', authRouter);
  api.use(requireAuth, rateLimit('api', 600, 60));
  api.use('/assistant', assistantRouter);
  api.use('/voice', voiceRouter);
  api.use(workspace);
  app.use('/api/v1', api);
  app.use('/api', () => {
    throw notFound('Endpoint');
  });

  // In production one process can serve the built website and the API from the same origin.
  const web = path.resolve(API_ROOT, '../web/dist');
  if (env.NODE_ENV === 'production' && existsSync(web)) {
    app.use(express.static(web, { index: false }));
    app.get(/.*/, (_req, res) => res.sendFile(path.join(web, 'index.html')));
  }
  app.use(errorHandler);
  return app;
}
