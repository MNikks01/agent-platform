import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import hooks from 'eslint-plugin-react-hooks';
import { readdirSync } from 'node:fs';
import tseslint from 'typescript-eslint';

// Each agent is a module of its own, so that one can be read, changed or moved out without the others.
// A new folder here is covered without a new rule.
const SHARED = 'shared';
const agents = readdirSync('packages/agents/src', { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && entry.name !== SHARED)
  .map(({ name }) => name);
const boundaries = [...agents, SHARED].map((own) => {
  const others = agents.filter((name) => name !== own).join('|');
  return {
    files: [
      `packages/agents/{src,evals}/${own}/**`,
      `packages/contracts/src/agents/${own}.ts`,
      `apps/*/src/agents/${own}/**`,
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              // Its folder, its file, its package, or the list of all agents.
              regex: `^(\\.|@platform/agents).*/(${others})(/|\\.ts$|$)|^(\\.\\./)+(src/|agents/)?index\\.tsx?$|^@platform/agents$`,
              message: 'An agent may not depend on another one. Put what both need into `shared`.',
            },
          ],
        },
      ],
    },
  };
});

// Agents and the runtime cause effects only through tools, and tools only through the adapters they are
// given. Then the checks of the tool executor cannot be walked around.
const OUTSIDE = 'child_process|cluster|dgram|dns|fs|http|http2|https|net|tls|vm|worker_threads';
const effects = {
  files: ['packages/{agents,agent-runtime}/src/**'],
  ignores: ['**/*.test.ts'],
  rules: {
    'no-restricted-globals': ['error', 'fetch', 'WebSocket', 'process'],
    'no-restricted-syntax': [
      'error',
      ...['ImportDeclaration', 'ImportExpression'].map((kind) => ({
        selector: `${kind}[source.value=/^(node:)?(${OUTSIDE})(\\u002F|$)/]`,
        message: 'Reach the outside through a tool and its adapter.',
      })),
    ],
  },
};
const execution = {
  files: ['packages/{agents,agent-runtime}/src/**'],
  ignores: ['**/*.test.ts', 'packages/agent-runtime/src/tool-caller.ts'],
  rules: {
    'no-restricted-properties': [
      'error',
      { object: 'tool', property: 'execute', message: 'Only the tool executor runs a tool.' },
    ],
  },
};

export default defineConfig(
  {
    ignores: [
      '**/node_modules',
      'coverage',
      '**/.next',
      '**/next-env.d.ts',
      '**/postcss.config.js',
      // Runs in k6, which has modules of its own.
      'load/traffic.js',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: { allowDefaultProject: ['eslint.config.js'] } },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      // Fastify plugins are async by contract even when they only register routes.
      '@typescript-eslint/require-await': 'off',
      'no-console': 'error',
      // `noUncheckedIndexedAccess` makes every `rows[0]` possibly undefined. After an insert that
      // returns its row, `!` states what the database guarantees and crashes on the same line if not.
      '@typescript-eslint/no-non-null-assertion': 'off',
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
      '@typescript-eslint/no-confusing-void-expression': [
        'error',
        { ignoreArrowShorthand: true, ignoreVoidReturningFunctions: true },
      ],
    },
  },
  ...boundaries,
  effects,
  execution,
  { files: ['apps/web/**/*.tsx', 'apps/web/**/use-*.ts'], ...hooks.configs.flat.recommended },
);
