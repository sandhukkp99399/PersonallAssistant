// End-to-end check of the production build in a real browser, with a throwaway database.
// The AI vendor is a local server speaking the Anthropic wire format, so the real adapter is exercised.
// Usage: npm run test:e2e   (E2E_SHOTS=<folder> saves screenshots; BROWSER_CHANNEL defaults to msedge)
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { chromium } from 'playwright';

const PORT = 5055;
const base = `http://localhost:${PORT}`;
const db = `pa_test_e2e_${randomBytes(4).toString('hex')}`;
const mongo = `${process.env.TEST_MONGODB_SERVER ?? 'mongodb://127.0.0.1:27017'}/${db}`;
const storage = path.join(tmpdir(), db);
const shots = process.env.E2E_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

const vendor = createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c)).on('end', async () => {
    const last = JSON.parse(raw).messages.at(-1);
    const text = JSON.stringify(last.content);
    const send = (e) => res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    send({ type: 'message_start', message: { id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-6', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 0 } } });
    const tool = !text.includes('tool_result') && text.includes('submit my lab report');
    if (tool) {
      send({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 't', name: 'create_task', input: {} } });
      const due = new Date(Date.now() + 60_000).toISOString();
      send({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify({ title: 'Submit lab report', priority: 'high', dueDate: due }) } });
    } else {
      const reply = text.includes('tool_result') ? 'I’ve prepared the task. Approve it below to add it to your list.' : 'Tides come from the **Moon’s gravity**.\n\n1. The near side is pulled most.\n2. The far side is pulled least.\n\n```js\nconst highTidesPerDay = 2;\n```';
      send({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
      for (const part of reply.match(/[\s\S]{1,12}/g)) { send({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: part } }); await new Promise((r) => setTimeout(r, 15)); }
    }
    send({ type: 'content_block_stop', index: 0 });
    send({ type: 'message_delta', delta: { stop_reason: tool ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 9 } });
    send({ type: 'message_stop' });
    res.end();
  });
}).listen(0);
await new Promise((r) => vendor.once('listening', r));

const api = spawn(process.execPath, ['dist/server.js'], {
  cwd: fileURLToPath(new URL('../../api', import.meta.url)), stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, NODE_ENV: 'production', PORT: String(PORT), WEB_APP_URL: base, MONGODB_URI: mongo, FILE_STORAGE_PATH: storage, JWT_ACCESS_SECRET: 'x'.repeat(40), JWT_REFRESH_SECRET: 'y'.repeat(40),
    AI_PROVIDER: 'anthropic', AI_API_KEY: 'test', AI_BASE_URL: `http://127.0.0.1:${vendor.address().port}`, REDIS_URL: '', EMAIL_PROVIDER: '', WEB_SEARCH_PROVIDER: '', STT_PROVIDER: '', TTS_PROVIDER: '', EMBEDDING_PROVIDER: '' },
});
let log = '';
api.stdout.on('data', (d) => (log += d));
api.stderr.on('data', (d) => (log += d));

let browser;
const problems = [];
const traffic = [];
try {
  for (let i = 0; !(await fetch(`${base}/health`).then((r) => r.ok, () => false)); i++) { assert(i < 60, `API did not start:\n${log}`); await new Promise((r) => setTimeout(r, 250)); }
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'msedge' });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, colorScheme: 'light' });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && !/status of (401|422)/.test(m.text()) && problems.push(`console: ${m.text()}`));
  page.on('response', (r) => r.url().includes('/api/') && traffic.push(`${r.status()} ${r.request().method()} ${r.url().slice(base.length)}`));
  page.on('requestfailed', (r) => traffic.push(`failed ${r.method()} ${r.url()} ${r.failure()?.errorText}`));
  const shot = (name) => shots && page.screenshot({ path: path.join(shots, `${name}.png`) });
  const step = (s) => console.log(`  ok  ${s}`);
  const button = (name, exact = true) => page.getByRole('button', { name, exact });

  await page.goto(`${base}/tasks`);
  await page.waitForURL('**/login');
  await page.goto(`${base}/register`);
  await button('Create account').click();
  await page.getByText('Name is required').waitFor();
  await page.getByLabel('Full name').fill('Asha Rao');
  await page.getByLabel('Email').fill('asha@example.com');
  await page.getByLabel('Password').fill('correct-horse-battery');
  await shot('01-register');
  await button('Create account').click();
  await page.getByRole('heading', { name: /Good .*, Asha/ }).waitFor();
  step('registration validates and opens the protected dashboard');

  await page.getByLabel('Ask the assistant').fill('Add a task to submit my lab report');
  await button('Send').click();
  const card = page.getByRole('region', { name: 'Approval needed: Create task' });
  await card.waitFor();
  await page.waitForURL(/assistant\/[a-f0-9]{24}/);
  await page.getByText('I’ve prepared the task').waitFor();
  await shot('02-approval');
  await card.getByRole('button', { name: 'Edit' }).click();
  await card.getByLabel('Title').fill('Submit chemistry lab report');
  await card.getByRole('button', { name: 'Approve changes' }).click();
  await page.getByText('Task "Submit chemistry lab report" was created.').waitFor();
  step('the assistant proposes a task; it is edited, approved and created');

  await page.getByLabel('Message', { exact: true }).fill('Explain tides');
  await page.keyboard.press('Enter');
  await page.getByText('highTidesPerDay').waitFor();
  await button('Regenerate reply').click();
  await page.getByRole('status').first().waitFor();
  await button('Regenerate reply').waitFor();
  assert.equal(await page.getByText('Explain tides').count(), 1, 'regenerating must not duplicate the question');
  await shot('03-chat');
  await page.reload();
  await page.getByText('highTidesPerDay').waitFor();
  await page.getByText('Submit chemistry lab report').first().waitFor();
  step('replies stream, regenerate, and persist across a reload');

  await page.getByRole('link', { name: 'Dashboard' }).click();
  await page.getByRole('checkbox', { name: 'Complete Submit chemistry lab report' }).click();
  await page.getByText('View as table').waitFor();
  step('completing the task updates the dashboard statistics');

  await page.getByRole('link', { name: 'Tasks', exact: true }).click();
  await button('Add task').first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Add task' }).click();
  await dialog.getByText('Title is required').waitFor();
  await dialog.getByLabel('Title').fill('Read chapter 4');
  await dialog.getByLabel('Priority').selectOption('urgent');
  await dialog.getByRole('button', { name: 'Add task' }).click();
  await page.getByText('Read chapter 4').waitFor();
  await page.getByRole('tab', { name: 'Reminders' }).click();
  await button('Add reminder').click();
  const soon = new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  await dialog.getByLabel('Title').fill('Drink water');
  await dialog.getByLabel('Remind me at').fill(soon);
  await dialog.getByRole('button', { name: 'Set reminder' }).click();
  await page.getByText('Drink water').waitFor();
  await page.getByRole('button', { name: /Notifications, \d+ unread/ }).click({ timeout: 40_000 });
  await page.getByText('Reminder: Drink water').waitFor();
  await page.keyboard.press('Escape');
  step('a reminder set by hand is fired by the background worker');

  await page.getByRole('link', { name: 'Calendar', exact: true }).click();
  await button('Add event').click();
  await dialog.getByLabel('Title').fill('Physics seminar');
  await dialog.getByRole('button', { name: 'Add event' }).click();
  await page.getByText('Physics seminar').first().waitFor();
  await shot('04-calendar-month');
  await page.getByRole('tab', { name: 'Week' }).click();
  await shot('05-calendar-week');
  await page.getByRole('link', { name: 'Goals', exact: true }).click();
  await button('Add goal').click();
  await dialog.getByLabel('Goal', { exact: true }).fill('Learn React');
  await dialog.getByLabel('Milestones').fill('JSX\nHooks');
  await dialog.getByRole('button', { name: 'Add goal' }).click();
  await page.getByRole('checkbox', { name: 'JSX' }).click();
  await page.getByText('50%').waitFor();
  step('events and goals save, and milestones drive progress');

  await page.getByRole('link', { name: 'Files', exact: true }).click();
  await page.getByLabel('Choose files').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Osmosis') });
  await page.getByText('notes.txt').waitFor();
  await button('Ask about notes.txt').click();
  await button('Remove notes.txt').waitFor();
  await page.getByRole('link', { name: 'Memory', exact: true }).click();
  await button('Add memory').click();
  await dialog.getByLabel('What to remember').fill('My password is hunter2');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await dialog.getByRole('alert').waitFor();
  await dialog.getByLabel('What to remember').fill('Prefers worked examples');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await page.getByText('Prefers worked examples').waitFor();
  await page.getByRole('switch', { name: 'Use memory' }).click();
  await page.getByRole('switch', { name: 'Use memory', checked: false }).waitFor();
  await shot('06-memory');
  step('files attach to chat; memory refuses secrets and can be turned off');

  await page.getByRole('link', { name: 'Search', exact: true }).click();
  await page.getByText('Web search isn’t connected').waitFor();
  await page.getByRole('link', { name: 'Activity', exact: true }).click();
  await page.getByText('Done: create task').waitFor();
  await page.goto(`${base}/settings?tab=appearance`);
  await page.getByRole('tab', { name: 'Dark', exact: true }).click();
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
  await page.getByRole('link', { name: 'Dashboard' }).click();
  await page.getByText('Learn React').waitFor();
  await shot('07-dashboard-dark');
  step('unconfigured search is reported honestly; settings persist');

  await page.setViewportSize({ width: 375, height: 780 });
  for (const p of ['', 'assistant', 'tasks', 'calendar', 'goals', 'files', 'memory', 'activity', 'search', 'settings']) {
    await page.goto(`${base}/${p}`);
    await page.locator('main h1, main h2').first().waitFor();
    await page.waitForLoadState('networkidle');
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth + Math.max(0, document.querySelector('main').scrollWidth - document.querySelector('main').clientWidth));
    if (over > 0) problems.push(`/${p} overflows a phone screen by ${over}px`);
    if (['', 'assistant', 'calendar', 'tasks'].includes(p)) await shot(`08-phone-${p || 'dashboard'}`);
  }
  step('every page fits a phone screen');

  await page.goto(`${base}/settings?tab=security`);
  await button('Sign out').click();
  await page.waitForURL('**/login');
  await page.goto(`${base}/tasks`);
  await page.waitForURL('**/login');
  step('signing out ends access');
  assert.deepEqual(problems, [], 'browser problems');
  console.log('End-to-end check passed.');
} catch (e) {
  if (shots && browser) await browser.contexts()[0]?.pages()[0]?.screenshot({ path: path.join(shots, 'failure.png') }).catch(() => {});
  console.error(e.message, '\nProblems:', problems, '\nLast requests:', traffic.slice(-12), '\nServer log:\n', log.slice(-2500));
  process.exitCode = 1;
} finally {
  await browser?.close();
  api.kill();
  vendor.close();
  await mongoose.connect(mongo);
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  await rm(storage, { recursive: true, force: true });
}
