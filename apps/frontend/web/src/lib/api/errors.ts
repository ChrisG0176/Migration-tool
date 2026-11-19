import { ApiError } from '@/lib/api-client';

/**
 * Normalised view of a failed backend call, for display.
 *
 * The backend's AllExceptionsFilter (packages/logger) answers
 * `{statusCode, message, correlationId, requestId, timestamp, path}`; Nest's
 * default shape may carry `message: string[]` (validation). Both are handled.
 * Nothing here ever includes request bodies, so secrets typed by the user can
 * never end up in an error message.
 */
export interface ApiErrorInfo {
  /** HTTP status, or null when the request never reached the gateway. */
  status: number | null;
  /** Primary, human-readable message from the backend (or the network error). */
  message: string;
  /** Additional messages, e.g. one per failed validation constraint. */
  details: string[];
  requestId?: string;
  correlationId?: string;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

export function describeApiError(err: unknown): ApiErrorInfo {
  if (err instanceof ApiError) {
    const body = (err.body && typeof err.body === 'object' ? err.body : {}) as Record<string, unknown>;
    const rawMessage = body['message'];
    let message: string;
    let details: string[] = [];
    if (Array.isArray(rawMessage)) {
      details = rawMessage.filter((m): m is string => typeof m === 'string');
      message = asString(body['error']) ?? details[0] ?? err.message;
      if (details.length === 1 && details[0] === message) details = [];
    } else {
      message = asString(rawMessage) ?? asString(body['error']) ?? err.message;
    }
    return {
      status: err.status,
      message,
      details,
      requestId: asString(body['requestId']),
      correlationId: asString(body['correlationId']),
    };
  }
  if (err instanceof Error) {
    return { status: null, message: err.message, details: [] };
  }
  return { status: null, message: String(err), details: [] };
}

export function isApiStatus(err: unknown, status: number): boolean {
  return err instanceof ApiError && err.status === status;
}
