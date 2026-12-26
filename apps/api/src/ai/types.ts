/** Provider-neutral contracts. Business code depends on this file, never on a vendor SDK. */
export type Part =
  | { type: 'text'; text: string }
  | { type: 'image'; mimeType: string; data: string }
  | { type: 'pdf'; name: string; data: string; text: string };

export interface ToolCall {
  id: string;
  name: string;
  input: unknown;
}
export interface ToolResult {
  id: string;
  content: string;
  isError?: boolean;
}
export interface ToolSpec {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export type ChatMessage =
  | { role: 'user'; content: Part[] }
  /** `native` holds the vendor's own blocks, which must be replayed unchanged inside a tool loop. */
  | { role: 'assistant'; text: string; toolCalls: ToolCall[]; native?: unknown }
  | { role: 'tool'; results: ToolResult[] };

export interface TextRequest {
  system: string;
  messages: ChatMessage[];
  tools?: ToolSpec[];
  signal?: AbortSignal;
  onText?: (delta: string) => void;
}
export interface TextResult {
  text: string;
  toolCalls: ToolCall[];
  stop: 'end' | 'tools' | 'length' | 'refusal';
  native?: unknown;
  usage: { input: number; output: number };
}
export interface TextProvider {
  name: string;
  model: string;
  stream(req: TextRequest): Promise<TextResult>;
}
export interface EmbeddingProvider {
  model: string;
  embed(texts: string[]): Promise<number[][]>;
}
export interface SpeechToText {
  transcribe(audio: Buffer, filename: string, mimeType: string): Promise<string>;
}
export interface TextToSpeech {
  voices: string[];
  speak(text: string, voice: string, speed: number): Promise<{ audio: Buffer; mimeType: string }>;
}

export interface Providers {
  text: TextProvider | null;
  embeddings: EmbeddingProvider | null;
  stt: SpeechToText | null;
  tts: TextToSpeech | null;
}
