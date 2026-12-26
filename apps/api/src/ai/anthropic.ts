import Anthropic from '@anthropic-ai/sdk';
import { mapProviderError } from './errors';
import type { ChatMessage, Part, TextProvider, TextRequest, TextResult } from './types';

type Beta = Anthropic.Beta.BetaMessageParam;

const toPart = (p: Part): Anthropic.Beta.BetaContentBlockParam => {
  if (p.type === 'text') return { type: 'text', text: p.text };
  if (p.type === 'image') return { type: 'image', source: { type: 'base64', media_type: p.mimeType as 'image/png', data: p.data } };
  return { type: 'document', title: p.name, source: { type: 'base64', media_type: 'application/pdf', data: p.data } };
};

const toMessage = (m: ChatMessage): Beta => {
  if (m.role === 'user') return { role: 'user', content: m.content.map(toPart) };
  if (m.role === 'assistant')
    return { role: 'assistant', content: (m.native as Anthropic.Beta.BetaContentBlockParam[] | undefined) ?? m.text };
  return {
    role: 'user',
    content: m.results.map((r) => ({ type: 'tool_result', tool_use_id: r.id, content: r.content, is_error: r.isError })),
  };
};

export function anthropicText(cfg: {
  apiKey?: string;
  baseURL?: string;
  model: string;
  effort: 'low' | 'medium' | 'high' | 'xhigh' | 'max';
}): TextProvider {
  // Without an explicit key the SDK resolves ANTHROPIC_API_KEY or an `ant auth login` profile itself.
  const client = new Anthropic({ ...(cfg.apiKey ? { apiKey: cfg.apiKey } : {}), ...(cfg.baseURL ? { baseURL: cfg.baseURL } : {}) });
  const supportsEffort = !/haiku-4|sonnet-4-5/.test(cfg.model);
  // If a safety classifier declines a benign request, let the API retry it on a fallback model.
  const supportsFallback = /^claude-(fable-5|opus-5|sonnet-5-[56])/.test(cfg.model);

  async function once(req: TextRequest, emitted: { any: boolean }): Promise<TextResult> {
    const stream = client.beta.messages.stream(
      {
        model: cfg.model,
        max_tokens: 32_000,
        system: req.system,
        cache_control: { type: 'ephemeral' },
        messages: req.messages.map(toMessage),
        ...(supportsEffort ? { output_config: { effort: cfg.effort } } : {}),
        ...(supportsFallback ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
        ...(req.tools?.length
          ? {
              tools: req.tools.map((t) => ({
                name: t.name,
                description: t.description,
                input_schema: t.inputSchema as Anthropic.Beta.BetaTool.InputSchema,
                eager_input_streaming: true,
              })),
            }
          : {}),
      },
      { signal: req.signal },
    );
    stream.on('text', (delta) => {
      emitted.any = true;
      req.onText?.(delta);
    });
    const msg = await stream.finalMessage();
    const text = msg.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
    // Tool calls run only on a clean tool_use stop; any other stop can leave a truncated call.
    const toolCalls =
      msg.stop_reason === 'tool_use'
        ? msg.content.flatMap((b) => (b.type === 'tool_use' ? [{ id: b.id, name: b.name, input: b.input }] : []))
        : [];
    return {
      text,
      toolCalls,
      stop: toolCalls.length ? 'tools' : msg.stop_reason === 'refusal' ? 'refusal' : msg.stop_reason === 'max_tokens' ? 'length' : 'end',
      native: msg.content,
      usage: {
        input: msg.usage.input_tokens + (msg.usage.cache_read_input_tokens ?? 0) + (msg.usage.cache_creation_input_tokens ?? 0),
        output: msg.usage.output_tokens,
      },
    };
  }

  return {
    name: 'anthropic',
    model: cfg.model,
    async stream(req) {
      const emitted = { any: false };
      try {
        try {
          return await once(req, emitted);
        } catch (e) {
          // Unparseable tool JSON or a dropped stream. Safe to repeat only if nothing was shown yet.
          if (req.signal?.aborted || e instanceof Anthropic.APIError || emitted.any) throw e;
          return await once(req, emitted);
        }
      } catch (e) {
        if (req.signal?.aborted) throw e;
        throw mapProviderError('anthropic', e);
      }
    },
  };
}
