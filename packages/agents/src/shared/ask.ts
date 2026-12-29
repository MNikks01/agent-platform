import type { ModelRequest, ModelResponse } from '@platform/agent-runtime';
import { z } from 'zod';

const TRIES = 3;

/**
 * Asks the model for an object. If the answer does not fit, the model hears what is wrong with it and
 * tries again. Undefined when no try fits.
 */
export async function ask<T extends z.ZodType>(
  generate: (request: ModelRequest) => Promise<ModelResponse>,
  request: ModelRequest & { schema: T },
): Promise<z.output<T> | undefined> {
  let { messages } = request;
  for (let left = TRIES; left > 0; left--) {
    const { object, text } = await generate({ ...request, messages });
    const parsed = request.schema.safeParse(object ?? asJson(text));
    if (parsed.success) return parsed.data;
    messages = [
      ...request.messages,
      { role: 'assistant', content: text || 'No answer.' },
      {
        role: 'user',
        content: `This answer does not fit:\n${z.prettifyError(parsed.error).slice(0, 2_000)}\nAnswer again, completely and in the form asked for.`,
      },
    ];
  }
  return undefined;
}

/** What could not be used comes without an object. Its text often shows what is wrong. */
function asJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
