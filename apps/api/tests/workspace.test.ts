import { beforeEach, expect, it } from 'vitest';
import { search } from '../src/integrations/search';
import { newUser, type TestUser, useDatabase } from './helpers';

useDatabase();
let a: TestUser, b: TestUser;
beforeEach(async () => {
  [a, b] = [await newUser('America/New_York'), await newUser()];
});

it('isolates every record type between users', async () => {
  const bodies: Record<string, object> = {
    '/tasks': { title: 't' },
    '/reminders': { title: 'r', scheduledAt: '2035-01-01T10:00' },
    '/goals': { title: 'g' },
    '/notes': { title: 'n' },
    '/calendar/events': { title: 'e', startAt: '2035-01-01T10:00', endAt: '2035-01-01T11:00' },
    '/memory': { category: 'goal', content: 'm' },
  };
  for (const [path, body] of Object.entries(bodies)) {
    const { _id } = (await a.post(path).send(body).expect(201)).body;
    expect((await b.get(path).expect(200)).body.total).toBe(0);
    if (path !== '/memory') await b.get(`${path}/${_id}`).expect(404);
    await b
      .patch(`${path}/${_id}`)
      .send(path === '/memory' ? { content: 'z' } : { title: 'z' })
      .expect(404);
    await b.del(`${path}/${_id}`).expect(404);
    expect((await a.get(path)).body.total).toBe(1);
    await a.del(`${path}/${_id}`).expect(204);
  }
});
it('filters, searches and pages tasks, treating input as text and never as a query', async () => {
  for (const [title, priority] of [
    ['Pay rent (May)', 'urgent'],
    ['Read book', 'low'],
    ['Call mum', 'low'],
  ])
    await a.post('/tasks').send({ title, priority });
  const titles = async (q: string) => (await a.get(`/tasks?${q}`).expect(200)).body.items.map((t: any) => t.title);
  expect(await titles('q=rent (')).toEqual(['Pay rent (May)']);
  expect(await titles('priority=low&limit=1&page=2')).toHaveLength(1);
  expect(await titles('q=.*')).toEqual([]);
  await a.get('/tasks?priority[$ne]=low').expect(200);
  await a.get('/tasks?priority=bogus').expect(422);
  await a.get('/tasks/not-an-id').expect(422);
});
it('reads times without an offset in the user’s zone', async () => {
  const t = (await a.post('/tasks').send({ title: 'x', dueDate: '2030-07-01T09:00' })).body;
  expect(t.dueDate).toBe('2030-07-01T13:00:00.000Z');
  const e = { title: 'e', startAt: '2030-07-01T09:00', endAt: '2030-07-01T08:00' };
  await a.post('/calendar/events').send(e).expect(400);
  const ok = (
    await a
      .post('/calendar/events')
      .send({ ...e, endAt: '2030-07-01T10:00' })
      .expect(201)
  ).body;
  await a.patch(`/calendar/events/${ok._id}`).send({ endAt: '2030-07-01T07:00' }).expect(400);
  expect((await a.get('/calendar/events?from=2030-07-01T09:30&to=2030-07-01T23:00')).body.total).toBe(1);
  await a.post('/reminders').send({ title: 'past', scheduledAt: '2020-01-01T00:00' }).expect(400);
});
it('derives goal progress from milestones', async () => {
  const g = (await a.post('/goals').send({ title: 'g', milestones: [{ title: '1', done: true }, { title: '2' }, { title: '3' }] })).body;
  expect(g.progress).toBe(33);
  expect((await a.patch(`/goals/${g._id}`).send({ status: 'completed' })).body.progress).toBe(100);
});
it('updates nested preferences without resetting the rest', async () => {
  await a
    .patch('/users/me')
    .send({ preferences: { notifications: { email: false } } })
    .expect(200);
  const me = (
    await a
      .patch('/users/me')
      .send({ timezone: 'Asia/Tokyo', preferences: { theme: 'dark' } })
      .expect(200)
  ).body;
  expect(me).toMatchObject({ timezone: 'Asia/Tokyo', preferences: { theme: 'dark', notifications: { email: false, inApp: true } } });
  await a.patch('/users/me').send({ timezone: 'Mars/Base' }).expect(422);
  const sneaky = (
    await a
      .patch('/users/me')
      .send({ emailVerified: true, accountStatus: 'x', preferences: { memory: { enabled: false } } })
      .expect(200)
  ).body;
  expect(sneaky).toMatchObject({ emailVerified: false, accountStatus: 'active', preferences: { memory: { enabled: true } } });
});
it('accepts files by content, keeps them private and rejects disguised or oversized ones', async () => {
  const up = (data: Buffer, name: string) => a.post('/files/upload').attach('file', data, name);
  const pdf = Buffer.from(`%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 100]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj
4 0 obj<</Length 44>>stream
BT /F1 18 Tf 20 40 Td (Photosynthesis) Tj ET
endstream endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
trailer<</Root 1 0 R>>`);
  const f = (await up(pdf, 'bio.pdf').expect(201)).body;
  expect(f).toMatchObject({ mimeType: 'application/pdf', textStatus: 'extracted' });
  expect((await up(Buffer.from('नमस्ते'), 'नोट्स.txt').expect(201)).body.name).toBe('नोट्स.txt');
  await up(Buffer.from([0x4d, 0x5a, 0x90, 0, 3, 0, 0, 0]), 'photo.png').expect(415);
  await up(Buffer.from('PK\x03\x04 not a document'), 'x.docx').expect(415);
  await up(Buffer.alloc(1024 * 1024 + 1, 'a'), 'big.txt').expect(413);
  await b.get(`/files/${f._id}/content`).expect(404);
  const got = await a.get(`/files/${f._id}/content`).expect(200);
  expect(got.headers['content-disposition']).toContain('attachment');
  await b.del(`/files/${f._id}`).expect(404);
  await a.patch('/users/me').send({ profileImage: f._id }).expect(422);
  await a.del(`/files/${f._id}`).expect(204);
  await a.get(`/files/${f._id}/content`).expect(404);
});
it('searches through the provider, caches, and says when search is unavailable', async () => {
  await a.get('/search?q=react').expect(503);
  let calls = 0;
  search.provider = {
    name: 'test',
    async search() {
      calls++;
      return {
        hasMore: false,
        results: [{ title: 'T', url: 'https://example.org/', source: 'example.org', snippet: 's', publishedAt: null }],
      };
    },
  };
  try {
    expect((await a.get('/search?q=react').expect(200)).body).toMatchObject({ cached: false, results: [{ url: 'https://example.org/' }] });
    expect((await b.get('/search?q=React').expect(200)).body.cached).toBe(true);
    expect(calls).toBe(1);
    expect((await a.get('/search/history')).body.total).toBe(1);
    await a.del('/search/history').expect(204);
    expect((await b.get('/search/history')).body.total).toBe(1);
  } finally {
    search.provider = null;
  }
  await a.post('/voice/speak').send({ text: 'hi' }).expect(503);
});
