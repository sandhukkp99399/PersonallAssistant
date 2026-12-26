import { AppError, providerError } from '../utils/errors';
import { errInfo, log } from '../utils/logger';

/** Turns any vendor failure into a message a user can act on, without leaking vendor detail. */
export function mapProviderError(provider: string, e: unknown): AppError {
  if (e instanceof AppError) return e;
  const status = (e as { status?: number }).status;
  log.error('ai_provider_error', { provider, ...errInfo(e) });
  if (status === 401 || status === 403)
    return providerError('The AI provider rejected this server’s credentials. An administrator needs to check them.');
  if (status === 404) return providerError('The configured AI model was not found. An administrator needs to check AI_MODEL.');
  if (status === 429) return new AppError(503, 'provider_busy', 'The AI provider is rate-limiting requests. Try again in a minute.');
  if (status === 413)
    return new AppError(413, 'too_large', 'That is too much content for one request. Remove an attachment or start a new conversation.');
  if (status === 400) return providerError('The AI provider could not process this request. Try rephrasing it or removing attachments.');
  if (status && status >= 500) return new AppError(503, 'provider_down', 'The AI provider is having trouble right now. Try again shortly.');
  return new AppError(
    503,
    'provider_unreachable',
    'Could not reach the AI provider. Check the server’s connection and credentials, then try again.',
  );
}
