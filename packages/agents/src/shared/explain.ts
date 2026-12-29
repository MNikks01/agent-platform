import { RunError, type ModelRequest, type ModelResponse } from '@platform/agent-runtime';
import type { z } from 'zod';

/**
 * Asks the model for an explanation, and once more if the answer has the wrong form or leaves
 * something out. What is still missing then comes back, so that the report can say so.
 */
export async function explain<Schema extends z.ZodType, Item>(
  generate: (request: ModelRequest) => Promise<ModelResponse>,
  request: ModelRequest & { schema: Schema },
  missing: (written: z.output<Schema>) => Item[],
): Promise<{ written: z.output<Schema>; unexplained: Item[] }> {
  const ask = async () => request.schema.safeParse((await generate(request)).object);
  let parsed = await ask();
  if (!parsed.success || missing(parsed.data).length) {
    const second = await ask();
    if (second.success || !parsed.success) parsed = second;
  }
  if (!parsed.success) {
    throw new RunError('MODEL_OUTPUT_INVALID', 'The model did not answer in the form asked for');
  }
  return { written: parsed.data, unexplained: missing(parsed.data) };
}
