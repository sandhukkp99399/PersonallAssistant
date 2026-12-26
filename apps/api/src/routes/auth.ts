import { type Request, type Response, Router } from 'express';
import * as v from '@pa/shared-validation';
import { env } from '../config/env';
import { rateLimit, requireAuth } from '../middleware';
import { Session } from '../models';
import * as auth from '../services/auth';
import { AppError, notFound, unauthorized } from '../utils/errors';

const COOKIE = 'pa_refresh';
const cookie = {
  httpOnly: true,
  secure: env.NODE_ENV === 'production' && env.WEB_APP_URL.startsWith('https:'),
  sameSite: 'strict' as const,
  path: '/api/v1/auth',
};
const isMobile = (req: Request) => req.headers['x-client-type'] === 'mobile';

function deviceName(req: Request) {
  const ua = req.headers['user-agent'] ?? '';
  const pick = (list: [RegExp, string][], other: string) => list.find(([r]) => r.test(ua))?.[1] ?? other;
  const os = pick(
    [
      [/iPhone|iPad/, 'iOS'],
      [/Android/, 'Android'],
      [/Windows/, 'Windows'],
      [/Mac OS/, 'macOS'],
      [/Linux/, 'Linux'],
    ],
    'unknown system',
  );
  if (isMobile(req)) return `Mobile app on ${os}`;
  return `${pick(
    [
      [/Edg\//, 'Edge'],
      [/Firefox\//, 'Firefox'],
      [/Chrome\//, 'Chrome'],
      [/Safari\//, 'Safari'],
    ],
    'Browser',
  )} on ${os}`;
}
const client = (req: Request): auth.Client => ({ device: deviceName(req), ip: req.ip ?? '', client: isMobile(req) ? 'mobile' : 'web' });

function reply(req: Request, res: Response, r: { user: unknown; accessToken: string; refreshToken?: string }, status = 200) {
  const { refreshToken, ...body } = r;
  if (refreshToken && !isMobile(req)) res.cookie(COOKIE, refreshToken, { ...cookie, maxAge: env.REFRESH_TOKEN_DAYS * 864e5 });
  res.status(status).json(isMobile(req) ? { ...body, refreshToken } : body);
}
/** A custom header cannot be added by a cross-site form, so it backs up the SameSite cookie. */
function refreshTokenFrom(req: Request): string {
  if (!req.headers['x-client-type']) throw new AppError(400, 'missing_client_type', 'Send the X-Client-Type header.');
  const t = isMobile(req) ? req.body?.refreshToken : req.cookies[COOKIE];
  if (typeof t !== 'string' || !t) throw unauthorized();
  return t;
}

export const authRouter = Router();
const perIp = (name: string, max: number, s: number) => rateLimit(name, max, s);

authRouter.post('/register', perIp('register', 20, 3600), async (req, res) =>
  reply(req, res, await auth.register(v.registerSchema.parse(req.body), client(req)), 201),
);
authRouter.post(
  '/login',
  perIp('login-ip', 100, 900),
  rateLimit('login', 10, 900, (r) =>
    String(r.body?.email ?? '')
      .toLowerCase()
      .slice(0, 254),
  ),
  async (req, res) => reply(req, res, await auth.login(v.loginSchema.parse(req.body), client(req))),
);
authRouter.post('/refresh', perIp('refresh', 120, 900), async (req, res) => {
  try {
    reply(req, res, await auth.refresh(refreshTokenFrom(req)));
  } catch (e) {
    if (e instanceof AppError && e.status === 401) res.clearCookie(COOKIE, cookie);
    throw e;
  }
});
authRouter.post('/forgot-password', perIp('forgot', 10, 3600), async (req, res) => {
  await auth.forgotPassword(v.forgotPasswordSchema.parse(req.body).email);
  res.json({ message: 'If that address has an account, a reset link is on its way.' });
});
authRouter.post('/reset-password', perIp('reset', 20, 3600), async (req, res) => {
  const { token, password } = v.resetPasswordSchema.parse(req.body);
  await auth.resetPassword(token, password);
  res.json({ message: 'Your password has been changed. Sign in with the new one.' });
});
authRouter.post('/verify-email', perIp('verify', 30, 3600), async (req, res) => {
  await auth.verifyEmail(v.tokenSchema.parse(req.body).token);
  res.json({ message: 'Your email address is verified.' });
});

authRouter.use(requireAuth);
authRouter.get('/me', (req, res) => res.json(req.user));
authRouter.post('/resend-verification', rateLimit('resend', 5, 3600), async (req, res) => {
  if (!req.user.emailVerified) await auth.sendVerification(req.user);
  res.json({ message: 'A new verification link is on its way.' });
});
authRouter.post('/logout', async (req, res) => {
  await Session.deleteOne({ _id: req.sessionId, userId: req.actor.id });
  res.clearCookie(COOKIE, cookie).status(204).end();
});
authRouter.post('/logout-all', async (req, res) => {
  await Session.deleteMany({ userId: req.actor.id });
  res.clearCookie(COOKIE, cookie).status(204).end();
});
authRouter.post('/change-password', rateLimit('password', 10, 900), async (req, res) => {
  const b = v.changePasswordSchema.parse(req.body);
  await auth.changePassword(req.user._id, req.sessionId, b.currentPassword, b.newPassword);
  res.json({ message: 'Password changed. Other devices were signed out.' });
});
authRouter.get('/sessions', async (req, res) => {
  const rows = await Session.find({ userId: req.actor.id }).sort({ lastUsedAt: -1 }).select('device ip lastUsedAt createdAt').lean();
  res.json(rows.map((s) => ({ ...s, current: String(s._id) === req.sessionId })));
});
authRouter.delete('/sessions/:id', async (req, res) => {
  const r = await Session.deleteOne({ _id: v.objectId.parse(req.params.id), userId: req.actor.id });
  if (!r.deletedCount) throw notFound('Device');
  res.status(204).end();
});
/** Native apps register here so push delivery can be added without an API change. */
authRouter.put('/push-token', async (req, res) => {
  const b = v.pushTokenSchema.parse(req.body);
  await Session.updateOne({ _id: req.sessionId, userId: req.actor.id }, { pushToken: b.token, pushPlatform: b.platform });
  res.status(204).end();
});
