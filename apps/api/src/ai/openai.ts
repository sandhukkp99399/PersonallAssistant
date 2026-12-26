import OpenAI, { toFile } from 'openai';
import { mapProviderError } from './errors';
import type { ChatMessage, EmbeddingProvider, Part, SpeechToText, TextProvider, TextToSpeech, ToolCall } from './types';

/** Vendor fields on a tool call, by call id. Gemini rejects the next request unless its signature is sent back. */
type Extras = Record<string, { extra_content: unknown }>;
type Param = OpenAI.Chat.Completions.ChatCompletionMessageParam;

const toPart = (p: Part): OpenAI.Chat.Completions.ChatCompletionContentPart => {
  if (p.type === 'text') return { type: 'text', text: p.text };
  if (p.type === 'image') return { type: 'image_url', image_url: { url: `data:${p.mimeType};base64,${p.data}` } };
  return { type: 'text', text: `Document "${p.name}":\n${p.text || '(no readable text was found in this PDF)'}` };
};
const toMessages = (m: ChatMessage): Param[] => {
  if (m.role === 'user') return [{ role: 'user', content: m.content.map(toPart) }];
  if (m.role === 'tool') return m.results.map((r) => ({ role: 'tool', tool_call_id: r.id, content: r.content }));
  return [
    {
      role: 'assistant',
      content: m.text || null,
      ...(m.toolCalls.length
        ? {
            tool_calls: m.toolCalls.map((c) => ({
              id: c.id,
              type: 'function' as const,
              function: { name: c.name, arguments: JSON.stringify(c.input) },
              ...(m.native as Extras | undefined)?.[c.id],
            })),
          }
        : {}),
    },
  ];
};

/** Works with OpenAI and any service that implements its chat completions API (set AI_BASE_URL). */
export function openaiText(cfg: { apiKey: string; baseURL?: string; model: string }): TextProvider {
  const client = new OpenAI({ apiKey: cfg.apiKey, baseURL: cfg.baseURL });
  return {
    // Shown on the Privacy page, so it must name the service that really receives the messages.
    name: cfg.baseURL ? new URL(cfg.baseURL).hostname.replace('generativelanguage.googleapis.com', 'Google Gemini') : 'OpenAI',
    model: cfg.model,
    async stream(req) {
      try {
        const stream = await client.chat.completions.create(
          {
            model: cfg.model,
            stream: true,
            stream_options: { include_usage: true },
            messages: [{ role: 'system', content: req.system }, ...req.messages.flatMap(toMessages)],
            ...(req.tools?.length
              ? {
                  tools: req.tools.map((t) => ({
                    type: 'function' as const,
                    function: { name: t.name, description: t.description, parameters: t.inputSchema },
                  })),
                }
              : {}),
          },
          { signal: req.signal },
        );
        let text = '';
        let finish: string | null = null;
        const usage = { input: 0, output: 0 };
        const partial: { id: string; name: string; args: string }[] = [];
        const extras: Extras = {};
        for await (const chunk of stream) {
          if (chunk.usage) Object.assign(usage, { input: chunk.usage.prompt_tokens, output: chunk.usage.completion_tokens });
          const choice = chunk.choices[0];
          if (!choice) continue;
          if (choice.delta.content) {
            text += choice.delta.content;
            req.onText?.(choice.delta.content);
          }
          for (const d of choice.delta.tool_calls ?? []) {
            // Gemini omits the index and sends each call whole, so a new id means a new call.
            const known = partial.findIndex((p) => p?.id === d.id);
            const index = d.index ?? (!d.id ? Math.max(partial.length - 1, 0) : known >= 0 ? known : partial.length);
            const slot = (partial[index] ??= { id: '', name: '', args: '' });
            slot.id ||= d.id ?? '';
            slot.name ||= d.function?.name ?? '';
            slot.args += d.function?.arguments ?? '';
            if ('extra_content' in d) extras[slot.id] = { extra_content: d.extra_content };
          }
          finish = choice.finish_reason ?? finish;
        }
        req.signal?.throwIfAborted();
        const toolCalls: ToolCall[] =
          finish === 'length' || finish === 'content_filter'
            ? []
            : partial.filter(Boolean).map((p) => {
                let input: unknown = null; // null fails the tool's schema, so the model is told to retry
                try {
                  input = JSON.parse(p.args || '{}');
                } catch {}
                return { id: p.id, name: p.name, input };
              });
        return {
          text,
          toolCalls,
          stop: toolCalls.length ? 'tools' : finish === 'length' ? 'length' : finish === 'content_filter' ? 'refusal' : 'end',
          native: extras,
          usage,
        };
      } catch (e) {
        if (req.signal?.aborted) throw e;
        throw mapProviderError('openai', e);
      }
    },
  };
}

export function openaiEmbeddings(cfg: { apiKey: string; model: string }): EmbeddingProvider {
  const client = new OpenAI({ apiKey: cfg.apiKey });
  return {
    model: cfg.model,
    async embed(texts) {
      const res = await client.embeddings.create({ model: cfg.model, input: texts });
      return res.data.map((d) => d.embedding);
    },
  };
}
export function openaiStt(cfg: { apiKey: string; model: string }): SpeechToText {
  const client = new OpenAI({ apiKey: cfg.apiKey });
  return {
    async transcribe(audio, filename, mimeType) {
      try {
        const res = await client.audio.transcriptions.create({ model: cfg.model, file: await toFile(audio, filename, { type: mimeType }) });
        return res.text.trim();
      } catch (e) {
        throw mapProviderError('openai-stt', e);
      }
    },
  };
}
export function openaiTts(cfg: { apiKey: string; model: string }): TextToSpeech {
  const client = new OpenAI({ apiKey: cfg.apiKey });
  return {
    voices: ['alloy', 'ash', 'coral', 'echo', 'fable', 'nova', 'onyx', 'sage', 'shimmer'],
    async speak(input, voice, speed) {
      try {
        const res = await client.audio.speech.create({ model: cfg.model, voice, input, speed, response_format: 'mp3' });
        return { audio: Buffer.from(await res.arrayBuffer()), mimeType: 'audio/mpeg' };
      } catch (e) {
        throw mapProviderError('openai-tts', e);
      }
    },
  };
}
