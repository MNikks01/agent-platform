/**
 * Errors from libraries carry data: Drizzle puts query parameters in the message, Postgres puts row
 * values in `detail`, model clients attach the whole prompt. Only known-safe fields are logged.
 */
export function safeError(error: unknown, depth = 0): unknown {
  if (!(error instanceof Error)) return { type: typeof error };
  const { code } = error as { code?: unknown };
  const carriesQuery = 'params' in error;
  return {
    type: error.constructor.name,
    message: carriesQuery ? 'Database query failed' : error.message,
    ...(typeof code === 'string' && { code }),
    // Frames only: the first lines of a stack repeat the message.
    stack: error.stack
      ?.split('\n')
      .filter((line) => /^\s+at /.test(line))
      .join('\n'),
    ...(depth < 5 && error.cause !== undefined && { cause: safeError(error.cause, depth + 1) }),
    ...(depth < 5 &&
      error instanceof AggregateError && {
        errors: error.errors.map((inner) => safeError(inner, depth + 1)),
      }),
  };
}
