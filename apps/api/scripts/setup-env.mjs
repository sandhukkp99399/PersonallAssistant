// Creates apps/api/.env with random secrets. Never overwrites an existing file.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const at = (f) => fileURLToPath(new URL(`../${f}`, import.meta.url));
if (existsSync(at('.env'))) console.log('apps/api/.env already exists; left unchanged.');
else {
  const text = readFileSync(at('.env.example'), 'utf8').replace(/^(JWT_\w+_SECRET)=$/gm, (_, k) => `${k}=${randomBytes(48).toString('base64url')}`);
  writeFileSync(at('.env'), text);
  console.log('Created apps/api/.env. Add your AI, search, voice and email credentials there.');
}
