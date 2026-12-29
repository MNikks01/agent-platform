import { ToolError } from '@platform/agent-runtime';

/** Stands in for an adapter that this installation has no credentials for. The run says so and stops. */
export const notConfigured = (message: string) => () =>
  Promise.reject(new ToolError('NOT_CONFIGURED', message));
