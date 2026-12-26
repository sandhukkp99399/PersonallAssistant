import type { ErrorRequestHandler, RequestHandler } from 'express';
import mongoose from 'mongoose';
import multer from 'multer';
import { randomUUID } from 'node:crypto';
import { ZodError } from 'zod';
import { env } from '../config/env';
import type { UserDoc } from '../models';
import { authenticate } from '../services/auth';
import { hit } from '../services/kv';
import type { Actor } from '../services/records';
import { AppError, unauthorized } from '../utils/errors';
import { errInfo, log } from '../utils/logger';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      id: string;
      user: UserDoc;
      actor: Actor;
      sessionId: string;
    }
  }
}

export const requestId: RequestHandler = (req, res, next) => {
  req.id = randomUUID();
  res.setHeader('X-Request-Id', req.id);
  next();
};

export const requireAuth: RequestHandler = async (req, _res, next) => {
  const [scheme, token] = (req.headers.authorization ?? '').split(' ');
  if (scheme !== 'Bearer' || !token) throw unauthorized();
  const { user, sessionId } = await authenticate(token);
  req.user = user;
  req.sessionId = sessionId;
  req.actor = { id: String(user._id), timezone: user.timezone };
  next();
};

/** Counts by signed-in user when there is one, otherwise by address (plus an optional extra key). */
export const rateLimit =
  (name: string, max: number, seconds: number, extra?: (req: Parameters<RequestHandler>[0]) => string): RequestHandler =>
  async (req, res, next) => {
    const who = req.actor?.id ?? req.ip;
    if ((await hit(`rl:${name}:${who}:${extra?.(req) ?? ''}`, seconds)) > max) {
      res.setHeader('Retry-After', seconds);
      throw new AppError(429, 'rate_limited', 'Too many requests. Wait a little and try again.');
    }
    next();
  };

export const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: env.MAX_UPLOAD_MB * 1024 * 1024, files: 1, fields: 2 },
});

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  let e: AppError;
  if (err instanceof AppError) e = err;
  else if (err instanceof ZodError) {
    const fields = Object.fromEntries(err.issues.map((i) => [i.path.join('.') || 'form', i.message]));
    e = new AppError(422, 'validation_failed', err.issues[0]?.message ?? 'Check the highlighted fields.', fields);
  } else if (err instanceof multer.MulterError)
    e =
      err.code === 'LIMIT_FILE_SIZE'
        ? new AppError(413, 'file_too_large', `Files can be at most ${env.MAX_UPLOAD_MB} MB.`)
        : new AppError(400, 'bad_upload', 'That upload could not be read.');
  else if (err instanceof mongoose.Error.CastError) e = new AppError(404, 'not_found', 'Item not found.');
  else if (err?.type === 'entity.parse.failed') e = new AppError(400, 'bad_json', 'The request body is not valid JSON.');
  else if (err?.type === 'entity.too.large') e = new AppError(413, 'too_large', 'The request is too large.');
  else {
    const dbDown = mongoose.connection.readyState !== 1;
    log.error('request_failed', { requestId: req.id, method: req.method, route: req.route?.path, ...errInfo(err) });
    e = dbDown
      ? new AppError(503, 'database_unavailable', 'The database is temporarily unavailable. Try again shortly.')
      : new AppError(500, 'internal', 'Something went wrong. Try again.');
  }
  if (res.headersSent) return void res.end();
  res.status(e.status).json({ error: { code: e.code, message: e.message, ...(e.fields && { fields: e.fields }), requestId: req.id } });
};
