import { Router } from 'express';
import type { ChatEvent } from '@pa/shared-types';
import * as v from '@pa/shared-validation';
import { providers } from '../ai';
import { rateLimit, upload } from '../middleware';
import { ActionRequest, Conversation, Message } from '../models';
import { beginTurn, runTurn, serializeMessages } from '../services/assistant';
import { escapeRegex } from '../services/records';
import { AppError, notConfigured, notFound } from '../utils/errors';

export const assistantRouter = Router();
const id = (x: unknown) => v.objectId.parse(x);

assistantRouter.post('/chat', rateLimit('chat', 30, 60), async (req, res) => {
  const turn = await beginTurn(req.user, v.chatSchema.parse(req.body));
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  const abort = new AbortController();
  // "Stop generating" closes the connection, which also stops the provider call.
  res.on('close', () => abort.abort());
  const emit = (e: ChatEvent) => void (res.writable && res.write(`data: ${JSON.stringify(e)}\n\n`));
  const beat = setInterval(() => res.writable && res.write(': keep-alive\n\n'), 15_000);
  try {
    await runTurn(req.user, turn, emit, abort.signal);
  } finally {
    clearInterval(beat);
    res.end();
  }
});

const convo = async (userId: string, cid: unknown) => {
  const c = await Conversation.findOne({ _id: id(cid), userId }).lean();
  if (!c) throw notFound('Conversation');
  return c;
};
assistantRouter.get('/conversations', async (req, res) => {
  const { page, limit, q } = v.pageQuery.parse(req.query);
  const filter: Record<string, unknown> = { userId: req.actor.id, status: req.query.status === 'archived' ? 'archived' : 'active' };
  if (q) {
    const rx = { $regex: escapeRegex(q), $options: 'i' };
    const hits = await Message.distinct('conversationId', { userId: req.actor.id, content: rx });
    filter.$or = [{ title: rx }, { _id: { $in: hits } }];
  }
  const [items, total] = await Promise.all([
    Conversation.find(filter)
      .sort({ pinned: -1, updatedAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Conversation.countDocuments(filter),
  ]);
  res.json({ items, total, page, limit });
});
assistantRouter.post('/conversations', async (req, res) => {
  res.status(201).json(await Conversation.create({ ...v.conversationCreate.parse(req.body), userId: req.actor.id }));
});
assistantRouter.get('/conversations/:id', async (req, res) => {
  const c = await convo(req.actor.id, req.params.id);
  const rows = await Message.find({ conversationId: c._id, userId: req.actor.id }).sort({ createdAt: -1, _id: -1 }).limit(500).lean();
  res.json({ conversation: c, messages: await serializeMessages(req.actor.id, rows.reverse()) });
});
assistantRouter.patch('/conversations/:id', async (req, res) => {
  const c = await Conversation.findOneAndUpdate({ _id: id(req.params.id), userId: req.actor.id }, v.conversationUpdate.parse(req.body), {
    returnDocument: 'after',
    timestamps: false,
  }).lean();
  if (!c) throw notFound('Conversation');
  res.json(c);
});
assistantRouter.delete('/conversations/:id', async (req, res) => {
  const c = await convo(req.actor.id, req.params.id);
  const own = { conversationId: c._id, userId: req.actor.id };
  await Conversation.deleteOne({ _id: c._id, userId: req.actor.id });
  await Promise.all([
    Message.deleteMany(own),
    ActionRequest.updateMany({ ...own, approvalStatus: 'pending' }, { approvalStatus: 'cancelled' }),
  ]);
  res.status(204).end();
});

export const voiceRouter = Router();
const AUDIO = /^audio\/(webm|ogg|mp4|mpeg|mp3|wav|x-wav|wave|m4a|x-m4a|aac|flac)\b/;
voiceRouter.post('/transcribe', rateLimit('voice', 60, 600), upload.single('audio'), async (req, res) => {
  if (!providers.stt) throw notConfigured('Voice input');
  if (!req.file?.size) throw new AppError(422, 'empty_audio', 'No audio was recorded.');
  if (!AUDIO.test(req.file.mimetype)) throw new AppError(415, 'unsupported_audio', 'That audio format is not supported.');
  const mime = req.file.mimetype.split(';')[0]!;
  const ext = { 'audio/mp4': 'mp4', 'audio/x-m4a': 'm4a', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/wav': 'wav' }[mime] ?? 'webm';
  res.json({ text: await providers.stt.transcribe(req.file.buffer, `speech.${ext}`, mime) });
});
voiceRouter.post('/speak', rateLimit('voice', 60, 600), async (req, res) => {
  if (!providers.tts) throw notConfigured('Voice output');
  const { voice, speed } = req.user.preferences!.voice!;
  const { audio, mimeType } = await providers.tts.speak(
    v.speechSchema.parse(req.body).text,
    providers.tts.voices.includes(voice) ? voice : providers.tts.voices[0]!,
    speed,
  );
  res.type(mimeType).send(audio);
});
