import { env } from '../config/env';
import { anthropicText } from './anthropic';
import { openaiEmbeddings, openaiStt, openaiText, openaiTts } from './openai';
import type { Providers } from './types';

/** The only place that maps configuration to vendors. A null slot means "not configured". */
export const providers: Providers = {
  text:
    env.AI_PROVIDER === 'anthropic'
      ? anthropicText({ apiKey: env.AI_API_KEY, baseURL: env.AI_BASE_URL, model: env.AI_MODEL ?? 'claude-opus-5-6', effort: env.AI_EFFORT })
      : env.AI_PROVIDER === 'openai'
        ? openaiText({ apiKey: env.AI_API_KEY!, baseURL: env.AI_BASE_URL, model: env.AI_MODEL! })
        : null,
  embeddings: env.EMBEDDING_PROVIDER ? openaiEmbeddings({ apiKey: env.EMBEDDING_API_KEY!, model: env.EMBEDDING_MODEL }) : null,
  stt: env.STT_PROVIDER ? openaiStt({ apiKey: env.STT_API_KEY!, model: env.STT_MODEL }) : null,
  tts: env.TTS_PROVIDER ? openaiTts({ apiKey: env.TTS_API_KEY!, model: env.TTS_MODEL }) : null,
};
export type * from './types';
