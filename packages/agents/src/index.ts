import { createRegistry } from '@platform/agent-runtime';
import { diagnosticAgent } from './diagnostic.ts';

/** Every agent this installation offers. The API lists them and the worker runs them. */
export const agents = createRegistry([diagnosticAgent]);
export { diagnosticAgent };
