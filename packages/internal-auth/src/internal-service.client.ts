import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InternalAuthService } from './internal-auth.service';
import { canonicalBody, canonicalPathFromUrl } from './internal-auth.canonical';
import {
  DEFAULT_SERVICE_PORTS,
  GATEWAY_SERVICE_NAME,
  INTERNAL_CLIENT_DEFAULT_TIMEOUT_MS,
} from './internal-auth.constants';

export type InternalQueryValue = string | number | boolean | null | undefined;
export type InternalQuery = Record<string, InternalQueryValue | InternalQueryValue[]>;

export interface InternalRequestOptions {
  query?: InternalQuery;
  /** Per-call timeout in ms (default PWT_MS_INTERNAL_HTTP_TIMEOUT_MS or 10 000). */
  timeoutMs?: number;
  /** Propagated correlation id (sent as x-request-id). */
  requestId?: string;
}

export type InternalJsonBody = Record<string, unknown> | unknown[];

/** Base class of every error thrown by InternalServiceClient. Messages never contain query, body, headers or secrets. */
export class InternalServiceError extends Error {
  constructor(
    message: string,
    readonly service: string,
    readonly method: string,
    /** Pathname only (no query string). */
    readonly path: string,
  ) {
    super(message);
    // Keep `instanceof` working when compiled to ES5 (this package's target).
    Object.setPrototypeOf(this, new.target.prototype);
    this.name = new.target.name;
  }
}

/** The target answered with a non-2xx status. `body` is the parsed response (if JSON), never logged by the client. */
export class InternalServiceHttpError extends InternalServiceError {
  constructor(service: string, method: string, path: string, readonly status: number, readonly body: unknown) {
    super(`Internal call ${method} ${service}${path} failed with HTTP ${status}`, service, method, path);
  }
}

export class InternalServiceTimeoutError extends InternalServiceError {
  constructor(service: string, method: string, path: string, readonly timeoutMs: number) {
    super(`Internal call ${method} ${service}${path} timed out after ${timeoutMs} ms`, service, method, path);
  }
}

/** Connection refused, DNS failure, reset, ... */
export class InternalServiceUnavailableError extends InternalServiceError {
  constructor(service: string, method: string, path: string, readonly causeMessage: string) {
    super(`Internal call ${method} ${service}${path} failed: ${causeMessage}`, service, method, path);
  }
}

/** The target answered 2xx but the body was not valid JSON. */
export class InternalServiceResponseError extends InternalServiceError {
  constructor(service: string, method: string, path: string) {
    super(`Internal call ${method} ${service}${path} returned an invalid JSON body`, service, method, path);
  }
}

/**
 * Typed HTTP client for internal service-to-service routes (ADR-003).
 *
 * Signs every request with the shared HMAC scheme (InternalAuthService) using
 * exactly the canonical path (pathname + query of the URL actually requested)
 * and canonical body that the receiving InternalAuthGuard / JwtAuthGuard
 * verify.
 *
 * Target base URL: env `PWT_MS_<SERVICE>_INTERNAL_URL` (service name upper
 * case, `-` -> `_`, e.g. PWT_MS_MIGRATION_CENTER_INTERNAL_URL), default
 * `http://<service>:<default port>` (Docker Compose service DNS).
 * Caller identity: env `PWT_MS_SERVICE_NAME`.
 */
@Injectable()
export class InternalServiceClient {
  private readonly logger = new Logger(InternalServiceClient.name);

  constructor(
    private readonly internalAuth: InternalAuthService,
    private readonly config: ConfigService,
  ) {}

  get<T>(service: string, path: string, options: InternalRequestOptions = {}): Promise<T> {
    return this.request<T>('GET', service, path, undefined, options);
  }

  post<T>(service: string, path: string, body?: InternalJsonBody, options: InternalRequestOptions = {}): Promise<T> {
    return this.request<T>('POST', service, path, body, options);
  }

  /** Resolves the base URL of a service (exposed for diagnostics/tests). */
  resolveBaseUrl(service: string): string {
    const envKey = `PWT_MS_${service.toUpperCase().replace(/-/g, '_')}_INTERNAL_URL`;
    const configured = this.config.get<string>(envKey);
    if (configured) return configured.replace(/\/+$/, '');

    if (!Object.prototype.hasOwnProperty.call(DEFAULT_SERVICE_PORTS, service)) {
      throw new Error(`Unknown internal service "${service}" and ${envKey} is not set`);
    }
    return `http://${service}:${DEFAULT_SERVICE_PORTS[service]}`;
  }

  async request<T>(
    method: 'GET' | 'POST',
    service: string,
    path: string,
    body: InternalJsonBody | undefined,
    options: InternalRequestOptions = {},
  ): Promise<T> {
    if (!path.startsWith('/') || path.startsWith('//') || path.includes('?') || path.includes('#')) {
      throw new Error('InternalServiceClient: path must be an absolute path without query/fragment (use options.query)');
    }

    const base = this.resolveBaseUrl(service);
    const url = new URL(base + path);
    if (url.origin !== new URL(base).origin) {
      throw new Error('InternalServiceClient: path must not change the target origin');
    }
    for (const [key, raw] of Object.entries(options.query ?? {})) {
      const values = Array.isArray(raw) ? raw : [raw];
      for (const v of values) {
        if (v !== undefined && v !== null) url.searchParams.append(key, String(v));
      }
    }

    const callerName = this.config.get<string>('PWT_MS_SERVICE_NAME') ?? 'unknown-service';
    if (callerName === GATEWAY_SERVICE_NAME) {
      // Internal routes reject gateway-signed requests by design.
      throw new Error('InternalServiceClient must not be used by the gateway');
    }

    const bodyStr = body === undefined ? undefined : JSON.stringify(body);
    // Sign exactly what the receiver will see: the request target as sent and
    // the canonical form of the body AFTER a JSON round trip (the receiver
    // re-serialises the parsed body; e.g. `{a: undefined}` arrives as `{}`).
    const signedPath = canonicalPathFromUrl(url);
    const signedBody = bodyStr === undefined ? '' : canonicalBody(JSON.parse(bodyStr));
    const authHeaders = this.internalAuth.signRequest(method, signedPath, signedBody, callerName);

    const headers: Record<string, string> = { accept: 'application/json', ...authHeaders };
    if (bodyStr !== undefined) headers['content-type'] = 'application/json';
    if (options.requestId) headers['x-request-id'] = options.requestId;

    const timeoutMs = options.timeoutMs
      ?? Number(this.config.get<string>('PWT_MS_INTERNAL_HTTP_TIMEOUT_MS') ?? INTERNAL_CLIENT_DEFAULT_TIMEOUT_MS);
    const pathname = url.pathname;

    let response: Response;
    try {
      response = await fetch(url.toString(), {
        method,
        headers,
        body: bodyStr,
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      const name = (err as { name?: string })?.name;
      if (name === 'TimeoutError' || name === 'AbortError') {
        this.logger.warn(`Internal call ${method} ${service}${pathname} timed out after ${timeoutMs} ms`);
        throw new InternalServiceTimeoutError(service, method, pathname, timeoutMs);
      }
      const cause = (err as { cause?: { code?: string; message?: string } })?.cause;
      const causeMessage = cause?.code ?? cause?.message ?? (err instanceof Error ? err.message : 'request failed');
      this.logger.warn(`Internal call ${method} ${service}${pathname} failed: ${causeMessage}`);
      throw new InternalServiceUnavailableError(service, method, pathname, causeMessage);
    }

    const text = await response.text();
    let parsed: unknown = undefined;
    let parseFailed = false;
    if (text.length > 0) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parseFailed = true;
      }
    }

    if (!response.ok) {
      this.logger.warn(`Internal call ${method} ${service}${pathname} -> HTTP ${response.status}`);
      throw new InternalServiceHttpError(service, method, pathname, response.status, parseFailed ? undefined : parsed);
    }
    if (parseFailed) {
      throw new InternalServiceResponseError(service, method, pathname);
    }
    return parsed as T;
  }
}
