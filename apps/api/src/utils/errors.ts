export class AppError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public fields?: Record<string, string>,
  ) {
    super(message);
  }
}
export const notFound = (what = 'Item') => new AppError(404, 'not_found', `${what} not found.`);
export const badRequest = (msg: string, code = 'bad_request') => new AppError(400, code, msg);
export const unauthorized = (msg = 'Please sign in.', code = 'unauthorized') => new AppError(401, code, msg);
export const conflict = (msg: string, code = 'conflict') => new AppError(409, code, msg);
/** An optional integration has no credentials. Reported honestly rather than simulated. */
export const notConfigured = (what: string) =>
  new AppError(503, 'not_configured', `${what} is not set up on this server yet. An administrator needs to add its credentials.`);
export const providerError = (msg: string) => new AppError(502, 'provider_error', msg);
