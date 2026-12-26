import { ActivityLog, type Id } from '../models';

/** Audit trail shown on the Activity page. */
export const record = (userId: Id, type: string, summary: string) =>
  ActivityLog.create({ userId, type, summary: summary.slice(0, 300) }).then(() => undefined);
