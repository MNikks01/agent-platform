import type { Failure } from './store.ts';

/** A tool says it definitely did not do what was asked. The step may catch this and carry on. */
export class ToolError extends Error {
  readonly code: string;
  constructor(code: string, message: string, options?: ErrorOptions) {
    super(message, options);
    this.code = code;
  }
}

/** Ends the run with this reason. Steps cannot recover from it, even by catching it. */
export class RunError extends Error {
  readonly code: string;
  constructor(code: string, message: string, options?: ErrorOptions) {
    super(message, options);
    this.code = code;
  }
}

/** Why a run stops without being finished or failed. */
export type StopReason = 'suspended' | 'cancelled' | 'timed_out' | 'lease_lost' | 'shutdown';
export class RunStopped extends Error {
  readonly reason: StopReason;
  constructor(reason: StopReason) {
    super(`Run stopped: ${reason}`);
    this.reason = reason;
  }
}

/** Our own database call failed. The run is handed back to be tried again, not marked failed. */
export class InfrastructureError extends Error {}

export const toFailure = (error: ToolError | RunError): Failure => ({
  code: error.code,
  message: error.message.slice(0, 500),
});
