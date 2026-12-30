import {
  ToolError,
  type Agent,
  type LanguageModel,
  type StepContext,
} from '@platform/agent-runtime';

/**
 * Runs an agent in memory, for unit tests and evaluations. It has none of the runtime's guarantees:
 * those are tested in apps/worker/tests.
 */
export async function drive(agent: Agent, rawInput: unknown, model: LanguageModel) {
  const signal = AbortSignal.timeout(15 * 60_000);
  const usage: { tokens: number; costMicroUsd: number | null } = { tokens: 0, costMicroUsd: 0 };
  const calls: string[] = [];
  const seen = new Set<string>();
  const tools = { calls: 0, failed: 0, repeated: 0 };
  const callByName: StepContext<unknown>['callByName'] = async (name, input) => {
    const key = JSON.stringify([name, input]);
    tools.calls++;
    if (seen.has(key)) tools.repeated++;
    seen.add(key);
    try {
      return await execute(name, input);
    } catch (error) {
      tools.failed++;
      throw error;
    }
  };
  const execute: StepContext<unknown>['callByName'] = async (name, input) => {
    calls.push(name);
    const tool = agent.tools.find((candidate) => candidate.name === name)!;
    // Tools fail here with the same kind of error as in the runtime.
    const parsed = tool.input.safeParse(input);
    if (!parsed.success) throw new ToolError('INVALID_INPUT', parsed.error.message);
    if (tool.handoff) throw new ToolError('AGENT_OFF', 'There are no other agents here');
    const output = await tool.execute(parsed.data, {
      workspaceId: 'eval',
      userId: 'eval',
      idempotencyKey: 'eval',
      signal,
    });
    return tool.output.parse(output);
  };
  let { next, state } = agent.start(agent.input.parse(rawInput));
  for (let step = 0; step < agent.limits.maxSteps; step++) {
    const result = await agent.run(next, {
      state,
      signal,
      call: (tool, input) => callByName(tool.name, input) as Promise<never>,
      callByName,
      async generate(request) {
        const answer = await model.generate(
          { ...request, maxOutputTokens: request.maxOutputTokens ?? 8_192 },
          { signal, maxRetries: 2 },
        );
        usage.tokens += answer.inputTokens + answer.outputTokens;
        // One unknown price makes the whole cost unknown.
        usage.costMicroUsd =
          usage.costMicroUsd === null || answer.costMicroUsd === null
            ? null
            : usage.costMicroUsd + answer.costMicroUsd;
        return answer;
      },
    });
    if ('done' in result) return { output: result.done, usage, calls, tools };
    ({ next, state } = result);
  }
  throw new Error('The agent did not finish');
}
