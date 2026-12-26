import type { ErrorCode, ErrorResponse } from '@platform/contracts';
import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { hasZodFastifySchemaValidationErrors } from 'fastify-type-provider-zod';

const STATUS = {
  BAD_REQUEST: 400,
  VALIDATION_FAILED: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  INTERNAL: 500,
  EMAIL_DELIVERY_FAILED: 502,
  UNAVAILABLE: 503,
} as const satisfies Record<ErrorCode, number>;

/** An expected failure whose message is safe to show to the caller. */
export class AppError extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.code = code;
  }
}

function send(
  request: FastifyRequest,
  reply: FastifyReply,
  code: ErrorCode,
  message: string,
  details?: ErrorResponse['error']['details'],
) {
  const body: ErrorResponse = {
    error: { code, message, requestId: request.id, ...(details && { details }) },
  };
  // Serialised here so a route's response schemas cannot reject the error itself.
  return reply
    .status(STATUS[code])
    .type('application/json')
    .serializer((payload: unknown) => JSON.stringify(payload))
    .send(body);
}

export function registerErrorHandling(app: FastifyInstance): void {
  app.setNotFoundHandler((request, reply) => send(request, reply, 'NOT_FOUND', 'Route not found'));

  app.setErrorHandler((error: FastifyError | AppError, request, reply) => {
    if (error instanceof AppError) {
      if (STATUS[error.code] >= 500) request.log.error({ err: error }, 'request failed');
      return send(request, reply, error.code, error.message);
    }
    if (hasZodFastifySchemaValidationErrors(error)) {
      return send(
        request,
        reply,
        'VALIDATION_FAILED',
        'The request is invalid',
        error.validation.map((issue) => ({
          path: `${error.validationContext ?? 'body'}${issue.instancePath}`,
          message: issue.message ?? 'Invalid value',
        })),
      );
    }
    const status = 'statusCode' in error ? (error.statusCode ?? 500) : 500;
    if (status === 429) {
      return send(request, reply, 'RATE_LIMITED', 'Too many requests, try again later');
    }
    if (status >= 400 && status < 500) {
      return send(request, reply, 'BAD_REQUEST', error.message);
    }
    request.log.error({ err: error }, 'unhandled error');
    return send(request, reply, 'INTERNAL', 'Something went wrong');
  });
}
