import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { API_ROOT, env } from '../config/env';

/** Private file storage. Add another provider by implementing this interface. */
export interface FileStorage {
  put(key: string, data: Buffer): Promise<void>;
  get(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
}
const root = path.resolve(API_ROOT, env.FILE_STORAGE_PATH);
const resolve = (key: string) => {
  const p = path.resolve(root, key);
  if (!p.startsWith(root + path.sep)) throw new Error('Invalid storage key');
  return p;
};
export const storage: FileStorage = {
  async put(key, data) {
    await mkdir(path.dirname(resolve(key)), { recursive: true });
    await writeFile(resolve(key), data, { flag: 'wx' });
  },
  get: (key) => readFile(resolve(key)),
  remove: (key) => rm(resolve(key), { force: true }),
};
