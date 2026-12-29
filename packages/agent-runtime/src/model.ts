import type { z } from 'zod';

export type Message =
  | { role: 'user' | 'assistant'; content: string }
  | { role: 'assistant'; content: string; toolCalls: ModelToolCall[] }
  | { role: 'tool'; toolCallId: string; toolName: string; output: unknown };

export interface ModelToolCall {
  id: string;
  name: string;
  /** What the model wrote. Unchecked until a tool call validates it. */
  input: unknown;
}

export interface ModelRequest {
  /** Provider and model, such as `anthropic/claude-sonnet-5-6`. */
  model: string;
  system: string;
  messages: Message[];
  tools?: { name: string; description: string; input: z.ZodType }[];
  /** Ask for an object of this shape instead of text. */
  schema?: z.ZodType;
  maxOutputTokens?: number;
}

export interface ModelResponse {
  text: string;
  object: unknown;
  toolCalls: ModelToolCall[];
  finishReason: string;
  inputTokens: number;
  outputTokens: number;
  costMicroUsd: number | null;
}

/** The only thing the runtime knows about language models. Adapters live in the worker. */
export interface LanguageModel {
  generate(
    request: ModelRequest & { maxOutputTokens: number },
    options: { signal: AbortSignal; maxRetries: number },
  ): Promise<ModelResponse>;
  /** Millionths of a US dollar for so many tokens, without any discount. Null if the price is not known. */
  estimate?(model: string, inputTokens: number, outputTokens: number): number | null;
}
