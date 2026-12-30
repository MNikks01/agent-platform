import { createAnthropic } from '@ai-sdk/anthropic';
import { createOpenAI } from '@ai-sdk/openai';
import {
  RunError,
  type LanguageModel,
  type Message,
  type ModelRequest,
  type ModelResponse,
} from '@platform/agent-runtime';
import {
  APICallError,
  generateText,
  NoObjectGeneratedError,
  Output,
  RetryError,
  tool,
  type LanguageModelUsage,
  type ToolSet,
  type ModelMessage,
  type LanguageModel as SdkModel,
} from 'ai';
import { setTimeout as delay } from 'node:timers/promises';
import type { Config } from './config.ts';
import { costMicroUsd, priceOf, type ModelPrice } from './prices.ts';

type Provider = (modelId: string) => SdkModel;

type Keys = Pick<
  Config,
  | 'ANTHROPIC_API_KEY'
  | 'OPENAI_API_KEY'
  | 'OPENROUTER_API_KEY'
  | 'NVIDIA_API_KEY'
  | 'GEMINI_API_KEY'
>;

/** Services with many models that speak the older form of OpenAI's API. */
const COMPATIBLE = [
  ['openrouter', 'https://openrouter.ai/api/v1', 'OPENROUTER_API_KEY'],
  ['nvidia', 'https://integrate.api.nvidia.com/v1', 'NVIDIA_API_KEY'],
  ['gemini', 'https://generativelanguage.googleapis.com/v1beta/openai', 'GEMINI_API_KEY'],
] as const;

export function configuredProviders(config: Keys): Map<string, Provider> {
  const providers = new Map<string, Provider>();
  if (config.ANTHROPIC_API_KEY) {
    providers.set('anthropic', createAnthropic({ apiKey: config.ANTHROPIC_API_KEY }));
  }
  if (config.OPENAI_API_KEY) {
    providers.set('openai', createOpenAI({ apiKey: config.OPENAI_API_KEY }));
  }
  for (const [name, baseURL, key] of COMPATIBLE) {
    const apiKey = config[key];
    if (!apiKey) continue;
    const service = createOpenAI({ name, baseURL, apiKey });
    providers.set(name, (modelId) => service.chat(modelId));
  }
  return providers;
}

/** Providers count requests by the minute, and the quick retries of the library are over in seconds. */
const BUSY_WAITS_MS = [20_000, 40_000, 60_000];

/** The only file that knows the vendor library. */
export function createLanguageModel(
  providers: ReadonlyMap<string, Provider>,
  prices: ReadonlyMap<string, ModelPrice> = new Map(),
  busyWaitsMs: readonly number[] = BUSY_WAITS_MS,
): LanguageModel {
  return {
    async generate(request, { signal, maxRetries }) {
      const slash = request.model.indexOf('/');
      const provider = providers.get(request.model.slice(0, slash));
      if (!provider) {
        throw new RunError('MODEL_UNAVAILABLE', `No API key is set up for "${request.model}"`);
      }
      // Every workspace has a budget in dollars, and this call could not count towards it.
      const price = priceOf(request.model, prices);
      if (!price) {
        throw new RunError(
          'MODEL_PRICE_UNKNOWN',
          `The price of "${request.model}" is not known, so no budget could limit it`,
        );
      }
      const ask = () =>
        generateText({
          model: provider(request.model.slice(slash + 1)),
          instructions: request.system,
          messages: request.messages.map(toSdkMessage),
          maxOutputTokens: request.maxOutputTokens,
          maxRetries,
          abortSignal: signal,
          ...(request.tools && { tools: toSdkTools(request.tools) }),
          ...(request.schema && { output: Output.object({ schema: request.schema }) }),
        });
      const askPatiently = async () => {
        for (const wait of maxRetries ? busyWaitsMs : []) {
          try {
            return await ask();
          } catch (error) {
            if (!isBusy(error)) throw error;
            // Not all at the same moment, if several runs were refused together.
            await delay(wait * (0.5 + Math.random() / 2), undefined, { signal });
          }
        }
        return ask();
      };
      try {
        const result = await askPatiently();
        return respond(price, result, {
          // A model may call tools instead of answering; reading `output` would then throw.
          object: request.schema && result.finishReason === 'stop' ? result.output : undefined,
          toolCalls: result.toolCalls.map((call) => ({
            id: call.toolCallId,
            name: call.toolName,
            input: call.input as unknown,
          })),
        });
      } catch (error) {
        if (signal.aborted) throw error;
        // The model answered, and was paid for, but not in the shape asked. The step decides.
        if (NoObjectGeneratedError.isInstance(error) && error.usage) {
          const { text = '', finishReason = 'other', usage } = error;
          return respond(price, { text, finishReason, usage }, {});
        }
        throw describeFailure(error);
      }
    },
    estimate(model, input, output) {
      const price = priceOf(model, prices);
      return price ? costMicroUsd(price, { input, output, cacheRead: 0, cacheWrite: 0 }) : null;
    },
  };
}

function respond(
  price: ModelPrice,
  result: { text: string; finishReason: string; usage: LanguageModelUsage },
  rest: Partial<Pick<ModelResponse, 'object' | 'toolCalls'>>,
): ModelResponse {
  const { inputTokens = 0, outputTokens = 0, inputTokenDetails } = result.usage;
  const cacheRead = inputTokenDetails.cacheReadTokens ?? 0;
  const cacheWrite = inputTokenDetails.cacheWriteTokens ?? 0;
  const input = inputTokens - cacheRead - cacheWrite;
  return {
    text: result.text,
    object: undefined,
    toolCalls: [],
    ...rest,
    finishReason: result.finishReason,
    inputTokens,
    outputTokens,
    costMicroUsd: costMicroUsd(price, { input, cacheRead, cacheWrite, output: outputTokens }),
  };
}

/** Anthropic says it in a sentence, or with status 402; OpenAI with a code, on status 429. */
const NO_CREDIT = /credit balance is too low|"billing_error"|"insufficient_quota"/;

const lastOf = (error: unknown) => (RetryError.isInstance(error) ? error.lastError : error);

/** Too many requests right now. Waiting does not help an account without credit. */
function isBusy(error: unknown): boolean {
  const last = lastOf(error);
  return (
    APICallError.isInstance(last) &&
    last.statusCode === 429 &&
    !NO_CREDIT.test(last.responseBody ?? '')
  );
}

/** The library's errors carry the whole prompt, so only what is written here leaves this file. */
function describeFailure(error: unknown): RunError {
  const last = lastOf(error);
  if (!APICallError.isInstance(last))
    return new RunError('MODEL_NO_ANSWER', 'The model call failed without an answer');
  const { statusCode, responseBody = '' } = last;
  if (NO_CREDIT.test(responseBody)) {
    return new RunError('MODEL_NO_CREDIT', 'The account at the model provider is out of credit');
  }
  if (statusCode === 401 || statusCode === 403) {
    return new RunError('MODEL_KEY_REJECTED', 'The model provider rejected its API key');
  }
  // A status of 200 comes with an answer that could not be read, which was paid for.
  if (!statusCode || statusCode < 400) {
    return new RunError('MODEL_NO_ANSWER', 'The model provider gave no readable answer');
  }
  return new RunError('MODEL_FAILED', `The model provider answered with status ${statusCode}`);
}

const toSdkTools = (tools: NonNullable<ModelRequest['tools']>): ToolSet =>
  // No `execute`: the library must never run a tool. The runtime does, after its own checks.
  Object.fromEntries(
    tools.map(({ name, description, input }) => [name, tool({ description, inputSchema: input })]),
  );

function toSdkMessage(message: Message): ModelMessage {
  if (message.role === 'tool') {
    const { toolCallId, toolName, output } = message;
    const value = JSON.stringify(output ?? null);
    return {
      role: 'tool',
      content: [{ type: 'tool-result', toolCallId, toolName, output: { type: 'text', value } }],
    };
  }
  if ('toolCalls' in message) {
    return {
      role: 'assistant',
      content: [
        ...(message.content ? [{ type: 'text' as const, text: message.content }] : []),
        ...message.toolCalls.map(({ id, name, input }) => ({
          type: 'tool-call' as const,
          toolCallId: id,
          toolName: name,
          input,
        })),
      ],
    };
  }
  return message;
}
