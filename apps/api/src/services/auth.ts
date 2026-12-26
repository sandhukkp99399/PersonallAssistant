import { createHmac, randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { email } from '../integrations/email';
import { storage } from '../integrations/storage';
import { FileMeta, type Id, OneTimeToken, OWNED, Session, User } from '../models';
import { AppError, badRequest, conflict, notConfigured, unauthorized } from '../utils/errors';
import { errInfo, log } from '../utils/logger';
import { record } from './activity';
import { notify } from './notifications';

const ROUNDS = env.NODE_ENV === 'test' ? 4 : 12;
const DUMMY = bcrypt.hashSync('not-a-real-password', ROUNDS);
/** Another tab may present the token that was just rotated; within this window that is not theft. */
const GRACE_MS = 30_000;
const mac = (t: string) => createHmac('sha256', env.JWT_REFRESH_SECRET).update(t).digest('hex');
const newToken = () => randomBytes(32).toString('base64url');
const sessionExpiry = () => new Date(Date.now() + env.REFRESH_TOKEN_DAYS * 864e5);

export interface Client {
  device: string;
  ip: string;
  client: 'web' | 'mobile';
}
const accessFor = (userId: Id, sid: unknown) =>
  jwt.sign({ sid: String(sid) }, env.JWT_ACCESS_SECRET, {
    subject: String(userId),
    expiresIn: env.ACCESS_TOKEN_MINUTES * 60,
    algorithm: 'HS256',
  });

async function openSession(userId: Id, c: Client) {
  const refreshToken = newToken();
  const s = await Session.create({ userId, tokenHash: mac(refreshToken), ...c, expiresAt: sessionExpiry() });
  return { accessToken: accessFor(userId, s._id), refreshToken };
}

export async function authenticate(token: string) {
  let claims: { sub: string; sid: string };
  try {
    claims = jwt.verify(token, env.JWT_ACCESS_SECRET, { algorithms: ['HS256'] }) as never;
  } catch {
    throw unauthorized('Your session has expired. Sign in again.', 'token_expired');
  }
  // Checked on every request so logout and device revocation take effect at once.
  const [session, user] = await Promise.all([Session.exists({ _id: claims.sid, userId: claims.sub }), User.findById(claims.sub)]);
  if (!session || !user || user.accountStatus !== 'active') throw unauthorized();
  return { user, sessionId: claims.sid };
}

export async function register(input: { name: string; email: string; password: string; timezone?: string }, c: Client) {
  const passwordHash = await bcrypt.hash(input.password, ROUNDS);
  let user;
  try {
    user = await User.create({ name: input.name, email: input.email, passwordHash, ...(input.timezone && { timezone: input.timezone }) });
  } catch (e) {
    if ((e as { code?: number }).code === 11000)
      throw new AppError(409, 'email_taken', 'An account with this email already exists.', {
        email: 'An account with this email already exists.',
      });
    throw e;
  }
  await sendVerification(user).catch((e) => log.error('verification_email_failed', errInfo(e)));
  return { user, ...(await openSession(user._id, c)) };
}
export async function login(input: { email: string; password: string }, c: Client) {
  const user = await User.findOne({ email: input.email }).select('+passwordHash');
  const ok = await bcrypt.compare(input.password, user?.passwordHash ?? DUMMY);
  if (!user || !ok) throw unauthorized('Email or password is incorrect.', 'invalid_credentials');
  if (user.accountStatus !== 'active') throw new AppError(403, 'account_suspended', 'This account is suspended.');
  const known = await Session.exists({ userId: user._id, device: c.device });
  const tokens = await openSession(user._id, c);
  await record(user._id, 'login', `Signed in from ${c.device}`);
  if (!known)
    await notify(user._id, {
      category: 'account',
      title: 'New sign-in',
      message: `Your account was signed in from ${c.device}.`,
      link: '/settings?tab=security',
      dedupeKey: `login:${user._id}:${Date.now()}`,
    });
  return { user, ...tokens };
}

export async function refresh(token: string) {
  const hash = mac(token);
  const next = newToken();
  let session = await Session.findOneAndUpdate(
    { tokenHash: hash, expiresAt: { $gt: new Date() } },
    { tokenHash: mac(next), previousHash: hash, rotatedAt: new Date(), lastUsedAt: new Date(), expiresAt: sessionExpiry() },
    { returnDocument: 'after' },
  );
  let refreshToken: string | undefined = next;
  if (!session) {
    session = await Session.findOne({ previousHash: hash });
    if (!session) throw unauthorized();
    if (Date.now() - +session.rotatedAt! > GRACE_MS) {
      // A used token came back late: assume it was copied and end the session for both holders.
      await session.deleteOne();
      log.warn('refresh_token_reuse', { sessionId: String(session._id) });
      throw unauthorized('For your security, please sign in again.', 'token_reused');
    }
    refreshToken = undefined;
  }
  const user = await User.findById(session.userId);
  if (!user || user.accountStatus !== 'active') throw unauthorized();
  return { user, accessToken: accessFor(user._id, session._id), refreshToken };
}

/* ---------- email links ---------- */
async function sendLink(user: { _id: Id; email: string }, purpose: 'verify' | 'reset', minutes: number, subject: string, intro: string) {
  if (!email.provider && env.NODE_ENV === 'production') throw notConfigured('Email');
  const token = newToken();
  await OneTimeToken.deleteMany({ userId: user._id, purpose });
  await OneTimeToken.create({ userId: user._id, purpose, tokenHash: mac(token), expiresAt: new Date(Date.now() + minutes * 60_000) });
  const link = `${env.WEB_APP_URL}/${purpose === 'verify' ? 'verify-email' : 'reset-password'}#token=${token}`;
  if (email.provider)
    await email.provider.send({
      to: user.email,
      subject,
      text: `${intro}\n\n${link}\n\nThis link works once and expires in ${minutes >= 120 ? `${minutes / 60} hours` : `${minutes} minutes`}.`,
    });
  else if (env.NODE_ENV === 'development') console.log(`\n[development only: no EMAIL_PROVIDER is set] ${subject}\n${link}\n`);
  return token;
}
export const sendVerification = (u: { _id: Id; email: string }) =>
  sendLink(u, 'verify', 1440, 'Verify your email address', 'Confirm this address for your Personal Assistant account:');
export async function forgotPassword(address: string) {
  if (!email.provider && env.NODE_ENV === 'production') throw notConfigured('Email');
  const user = await User.findOne({ email: address });
  // Not awaited: response time must not reveal whether the account exists.
  if (user)
    void sendLink(user, 'reset', 30, 'Reset your password', 'Use this link to choose a new password:').catch((e) =>
      log.error('reset_email_failed', errInfo(e)),
    );
}
async function consume(token: string, purpose: 'verify' | 'reset') {
  const t = await OneTimeToken.findOneAndDelete({ tokenHash: mac(token), purpose, expiresAt: { $gt: new Date() } });
  if (!t) throw badRequest('This link is invalid or has expired. Request a new one.', 'invalid_token');
  return t.userId;
}
export async function verifyEmail(token: string) {
  await User.updateOne({ _id: await consume(token, 'verify') }, { emailVerified: true });
}
export async function resetPassword(token: string, password: string) {
  const userId = await consume(token, 'reset');
  await User.updateOne({ _id: userId }, { passwordHash: await bcrypt.hash(password, ROUNDS), emailVerified: true });
  await Session.deleteMany({ userId });
  await record(userId, 'password_reset', 'Password was reset; all devices were signed out');
}
export async function checkPassword(userId: Id, password: string) {
  const u = await User.findById(userId).select('+passwordHash');
  if (!u || !(await bcrypt.compare(password, u.passwordHash))) throw new AppError(403, 'wrong_password', 'That password is incorrect.');
}
export async function changePassword(userId: Id, sessionId: string, current: string, next: string) {
  await checkPassword(userId, current);
  if (current === next) throw conflict('Choose a password you are not already using.');
  await User.updateOne({ _id: userId }, { passwordHash: await bcrypt.hash(next, ROUNDS) });
  await Session.deleteMany({ userId, _id: { $ne: sessionId } });
  await record(userId, 'password_changed', 'Password was changed; other devices were signed out');
}

/** Removes the account and everything it owns. Sessions go first so nothing new can be written. */
export async function deleteAccount(userId: Id, password: string) {
  await checkPassword(userId, password);
  await Session.deleteMany({ userId });
  const files = await FileMeta.find({ userId }).select('storageKey').lean();
  await Promise.all(files.map((f) => storage.remove(f.storageKey)));
  await User.deleteOne({ _id: userId });
  for (const model of Object.values(OWNED)) await model.deleteMany({ userId });
}
