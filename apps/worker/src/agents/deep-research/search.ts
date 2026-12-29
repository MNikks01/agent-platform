import { ToolError } from '@platform/agent-runtime';
import type { ResearchAdapters } from '@platform/agents/deep-research';
import { z } from 'zod';

const answer = z.object({
  results: z.array(z.object({ url: z.string(), title: z.string(), content: z.string() })),
});

const REASONS: Record<number, [code: string, message: string]> = {
  401: ['SEARCH_KEY_REJECTED', 'The search service rejected its API key'],
  429: ['SEARCH_RATE_LIMITED', 'The search service asked us to slow down'],
  432: ['SEARCH_QUOTA_USED', 'The search plan has no searches left'],
  433: ['SEARCH_QUOTA_USED', 'The search plan has reached its spending limit'],
};

const shift = (day: string, days: number) =>
  new Date(Date.parse(day) + days * 86_400_000).toISOString().slice(0, 10);

/** https://docs.tavily.com/documentation/api-reference/endpoint/search */
export function createTavilySearch(
  apiKey: string,
  origin = 'https://api.tavily.com',
): ResearchAdapters['search'] {
  return async (query, { signal, publishedAfter, publishedBefore }) => {
    const response = await fetch(`${origin}/search`, {
      method: 'POST',
      headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        query,
        search_depth: 'basic',
        max_results: 10,
        // The service leaves the days themselves out. The agent checks the exact days itself.
        ...(publishedAfter && { start_date: shift(publishedAfter, -1) }),
        ...(publishedBefore && { end_date: shift(publishedBefore, 1) }),
      }),
      redirect: 'error',
      signal,
    }).catch((cause: unknown) => {
      signal.throwIfAborted();
      throw new ToolError('SEARCH_UNREACHABLE', 'The search service did not answer', { cause });
    });
    if (!response.ok) {
      await response.body?.cancel();
      const [code, message] = REASONS[response.status] ?? [
        'SEARCH_FAILED',
        `The search service answered with status ${response.status}`,
      ];
      throw new ToolError(code, message);
    }
    const parsed = answer.safeParse(await response.json().catch(() => undefined));
    if (!parsed.success) {
      throw new ToolError('SEARCH_FAILED', 'The search service answered in an unknown form');
    }
    return parsed.data.results.map(({ url, title, content }) => ({ url, title, snippet: content }));
  };
}
