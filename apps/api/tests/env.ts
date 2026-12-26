import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
// Every test file gets its own throwaway database and storage folder. The suite never touches app data.
const run = `pa_test_${randomBytes(6).toString('hex')}`;
const server = (process.env.TEST_MONGODB_SERVER ?? 'mongodb://127.0.0.1:27017').replace(/\/$/, '');
Object.assign(process.env, {
  NODE_ENV: 'test',
  MONGODB_URI: `${server}/${run}`,
  FILE_STORAGE_PATH: path.join(tmpdir(), run),
  JWT_ACCESS_SECRET: 'a'.repeat(40),
  JWT_REFRESH_SECRET: 'b'.repeat(40),
  MAX_UPLOAD_MB: '1',
});
