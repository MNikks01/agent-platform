import { defineAgent, ToolError, type Message, type StepContext } from '@platform/agent-runtime';
import { architectureReport } from '@platform/contracts';
import { z } from 'zod';
import { trimConversation } from '../shared/conversation.ts';
import {
  gitRef,
  noSandbox,
  path,
  repositoryTools,
  repositoryUrl,
  type RepositoryAccess,
  type SandboxAdapter,
} from '../shared/repository.ts';
import { hideSecrets } from '../shared/secrets.ts';
import { judgement, MAX_FINDINGS, MAX_QUOTE, settle, SYSTEM } from './judgement.ts';
import { structureTool } from './structure-tool.ts';
import { diagramOf } from './structure.ts';

/**
 * Reviews how a public repository is built. Code counts the structure, the model reads and judges, and
 * code looks up every passage it quotes. Nothing of the repository is run, installed or changed.
 */

const MAX_TURNS = 30;
/** With so many turns left the model is told to come to an end. */
const LAST_TURNS = 3;

const input = z.object({
  repository: repositoryUrl.meta({
    title: 'Repository',
    description:
      'On GitHub, such as https://github.com/owner/name. A private one needs the GitHub connection under Settings.',
    maxLength: 200,
  }),
  ref: gitRef.default('HEAD').meta({ title: 'Branch, tag or commit', maxLength: 200 }),
  focus: z.string().trim().max(5_000).default('').meta({
    title: 'What matters to you',
    description:
      'Such as plans, expected load or a question about the design. It is sent to the model provider with parts of the code.',
  }),
  model: z.string().max(100).default('anthropic/claude-sonnet-5-6').meta({ title: 'Model' }),
});

const state = z.object({
  input,
  sandboxId: z.string(),
  commit: z.string(),
  files: z.number(),
  structure: architectureReport.shape.structure.optional(),
  messages: z.array(z.custom<Message>((value) => typeof value === 'object' && value !== null)),
  pending: z.array(z.object({ id: z.string(), name: z.string(), input: z.unknown() })),
  turns: z.number(),
  opened: z.array(z.string()),
  judged: judgement.optional(),
  gaps: z.array(z.string()),
});
type State = z.output<typeof state>;

export interface ArchitectureAdapters {
  sandbox: SandboxAdapter;
  /** For repositories that not everybody may read. */
  access?: RepositoryAccess;
}

export function createArchitectureAgent({
  sandbox = noSandbox,
  access,
}: Partial<ArchitectureAdapters> = {}) {
  // Only what reads. The others, which change and run things, do not exist for this agent.
  const { open, isolate, search, read, locate, close } = repositoryTools(sandbox, access);
  const measure = structureTool(sandbox);
  /** What the model sees. The sandbox is filled in by code. */
  const offered = { search, read };
  const modelTools = [
    {
      name: 'search',
      description: search.description,
      input: search.input.omit({ sandboxId: true }),
    },
    { name: 'read', description: read.description, input: read.input.omit({ sandboxId: true }) },
    { name: 'finish', description: 'Hands in the review.', input: judgement },
  ];
  /** The sandbox ends by itself anyway, so a failure here must not hide the result or the reason. */
  const closeQuietly = (call: StepContext<State>['call'], sandboxId: string) =>
    call(close, { sandboxId }).catch((error: unknown) => {
      if (!(error instanceof ToolError)) throw error;
    });

  return defineAgent({
    id: 'architecture-review',
    version: '2',
    name: 'Architecture Review',
    description:
      'Shows how a public repository is built, what in its design will cause trouble, and which decisions are open. Every finding quotes the code behind it. It only reads.',
    isFor: [
      'Understanding how the parts of a repository depend on each other',
      'Finding circles, weak boundaries and what breaks under load or when something fails',
      'A list of technical debt in the order of its weight, with options to decide on',
    ],
    isNotFor: [
      'Private repositories',
      'Finding single bugs or repairing anything. Software Engineering does that',
      'Measuring speed or load. It reads code and runs none',
    ],
    data: { readsPrivate: true, asksOutside: false },
    input,
    state,
    output: architectureReport,
    tools: [open, isolate, measure, search, read, locate, close],
    limits: {
      maxSteps: 2 * MAX_TURNS + 10,
      maxToolCalls: 120,
      maxTokens: 1_000_000,
      maxActiveMs: 30 * 60_000,
    },
    start: (parsed) => ({
      next: 'open',
      state: {
        input: parsed,
        sandboxId: '',
        commit: '',
        files: 0,
        messages: [],
        pending: [],
        turns: 0,
        opened: [],
        gaps: [],
      },
    }),
    steps: {
      async open({ state, call }) {
        const { repository, ref } = state.input;
        const { sandboxId, commit, files } = await call(open, { repository, ref });
        const material = { focus: hideSecrets(state.input.focus), files };
        const messages: Message[] = [{ role: 'user', content: JSON.stringify(material) }];
        return {
          next: 'measure',
          state: {
            ...state,
            sandboxId,
            commit,
            files: files.length,
            messages,
            gaps: files.length >= 2_000 ? ['Only the first 2,000 files were listed.'] : [],
          },
        };
      },

      /** Cuts the sandbox off first: from here on it only answers questions about its copy. */
      async measure({ state, call }) {
        const { sandboxId } = state;
        await call(isolate, { sandboxId });
        const { structure, isCut, otherLanguages } = await call(measure, { sandboxId }).catch(
          async (error: unknown) => {
            await closeQuietly(call, sandboxId);
            throw error;
          },
        );
        const gaps = [
          ...(isCut
            ? ['The repository is so large that only a part of its imports was counted.']
            : []),
          ...(otherLanguages.length
            ? [
                `Imports in ${otherLanguages.join(', ')} are not counted, only in TypeScript, JavaScript and Python.`,
              ]
            : []),
          ...(structure.unresolved
            ? [
                `${structure.unresolved} imports name a file that was not found, such as a generated one.`,
              ]
            : []),
        ];
        const message: Message = { role: 'user', content: JSON.stringify({ structure }) };
        return {
          next: 'think',
          state: {
            ...state,
            structure,
            messages: [...state.messages, message],
            gaps: [...state.gaps, ...gaps],
          },
        };
      },

      async think({ state, generate }) {
        if (state.turns >= MAX_TURNS) return { next: 'report', state };
        const left = MAX_TURNS - state.turns;
        const isLast = left <= LAST_TURNS;
        const { text, toolCalls } = await generate({
          model: state.input.model,
          system: isLast
            ? `${SYSTEM}\n\nThere is no more time to read. Call "finish" now with what you have checked.`
            : SYSTEM,
          messages: state.messages,
          tools: isLast ? modelTools.filter(({ name }) => name === 'finish') : modelTools,
          maxOutputTokens: 16_000,
        });
        const turns = state.turns + 1;
        if (toolCalls.length === 0) {
          const messages: Message[] = [
            ...state.messages,
            ...(text ? [{ role: 'assistant' as const, content: text }] : []),
            { role: 'user', content: 'Continue with the tools, or call "finish".' },
          ];
          return { next: 'think', state: { ...state, turns, messages } };
        }
        const messages: Message[] = [
          ...state.messages,
          { role: 'assistant', content: text, toolCalls },
        ];
        return { next: 'act', state: { ...state, turns, pending: toolCalls, messages } };
      },

      async act({ state, callByName }) {
        const results: Message[] = [];
        const opened = new Set(state.opened);
        let { judged } = state;
        for (const { id, name, input: raw } of state.pending) {
          let output: unknown;
          if (name === 'finish') {
            const parsed = judgement.safeParse(raw);
            if (parsed.success) judged = parsed.data;
            output = parsed.success ? 'Done.' : { error: z.prettifyError(parsed.error) };
          } else if (!Object.hasOwn(offered, name)) {
            // A name that was not offered is refused here too, not only left out of the list.
            output = { error: `There is no tool "${name}"` };
          } else {
            const given = typeof raw === 'object' ? raw : {};
            try {
              output = await callByName(offered[name as keyof typeof offered].name, {
                ...given,
                sandboxId: state.sandboxId,
              });
              if (name === 'read') opened.add((given as { path: string }).path);
            } catch (error) {
              if (!(error instanceof ToolError)) throw error;
              output = { error: error.message };
            }
          }
          results.push({ role: 'tool', toolCallId: id, toolName: name, output });
        }
        return {
          next: judged ? 'report' : 'think',
          state: {
            ...state,
            pending: [],
            opened: [...opened],
            judged,
            messages: trimConversation([...state.messages, ...results]),
          },
        };
      },

      /** Looks up every quotation in its file. What is not there is not reported. */
      async report({ state, call }) {
        const { sandboxId, judged, structure } = state;
        const findings = (judged?.findings ?? []).slice(0, MAX_FINDINGS).map((finding) => ({
          ...finding,
          evidence: finding.evidence.slice(0, 5),
        }));
        const passages = findings.flatMap(({ evidence }) => evidence);
        const known = passages.filter(
          ({ file, quote }) => path.safeParse(file).success && quote.length <= MAX_QUOTE,
        );
        const lines: (number | null)[] = [];
        for (let from = 0; from < known.length; from += 50) {
          const quotes = known
            .slice(from, from + 50)
            .map(({ file, quote }) => ({ path: file, quote }));
          lines.push(...(await call(locate, { sandboxId, quotes })).lines);
        }
        await closeQuietly(call, sandboxId);
        const settled = settle(
          { findings, decisions: judged?.decisions ?? [] },
          passages.map((passage) => lines[known.indexOf(passage)] ?? null),
        );
        return {
          done: {
            repository: state.input.repository,
            commit: state.commit,
            summary: judged?.summary ?? 'The review ended at its turn limit, without a judgement.',
            structure: structure!,
            diagram: diagramOf(structure!.components),
            findings: settled.findings,
            decisions: settled.decisions,
            opened: state.opened,
            files: state.files,
            gaps: [...state.gaps, ...settled.gaps],
          },
        };
      },
    },
  });
}
