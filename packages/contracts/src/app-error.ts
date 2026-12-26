import type { ErrorCode } from './api.ts';

/** An expected failure whose message is safe to show to the caller. */
export class AppError extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.code = code;
  }
}
