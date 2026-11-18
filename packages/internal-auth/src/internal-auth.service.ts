import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, randomBytes, timingSafeEqual } from 'crypto';
import Redis from 'ioredis';
import {
  INTERNAL_HEADER_SIGNATURE,
  INTERNAL_HEADER_TIMESTAMP,
  INTERNAL_HEADER_SERVICE,
  INTERNAL_HEADER_NONCE,
  SIGNATURE_MAX_AGE_MS,
  INTERNAL_AUTH_VERIFIED,
  INTERNAL_AUTH_CALLER,
  GATEWAY_SERVICE_NAME,
} from './internal-auth.constants';
import { canonicalBody } from './internal-auth.canonical';

export interface InternalAuthHeaders {
  [INTERNAL_HEADER_SIGNATURE]: string;
  [INTERNAL_HEADER_TIMESTAMP]: string;
  [INTERNAL_HEADER_SERVICE]: string;
  [INTERNAL_HEADER_NONCE]: string;
}

/** Minimal shape of an incoming HTTP request (Express request compatible). */
export interface InternalHttpRequest {
  method: string;
  /** Express: full request target incl. query string, before any routing. */
  originalUrl?: string;
  url?: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
}

/** Upper bound for the in-process nonce cache (fallback when Redis is unavailable). */
const LOCAL_NONCE_CACHE_MAX = 10_000;

@Injectable()
export class InternalAuthService {
  private readonly logger = new Logger(InternalAuthService.name);
  private readonly secret: string;
  /** nonce -> expiry (epoch ms). Used when Redis is not configured or unreachable. */
  private readonly localNonces = new Map<string, number>();

  constructor(private readonly config: ConfigService) {
    this.secret = this.config.getOrThrow<string>('PWT_MS_INTERNAL_AUTH_SECRET');
  }

  signRequest(
    method: string,
    path: string,
    body: string,
    serviceName: string,
  ): InternalAuthHeaders {
    const timestamp = Date.now().toString();
    const nonce = randomBytes(16).toString('hex');
    const payload = this.buildPayload(method, path, body, timestamp, nonce, serviceName);
    const signature = this.computeHmac(payload);

    return {
      [INTERNAL_HEADER_SIGNATURE]: signature,
      [INTERNAL_HEADER_TIMESTAMP]: timestamp,
      [INTERNAL_HEADER_SERVICE]: serviceName,
      [INTERNAL_HEADER_NONCE]: nonce,
    };
  }

  /**
   * Verifies an incoming request against the HMAC scheme, using the canonical
   * path (`originalUrl`, i.e. path + query) and the canonical body.
   *
   * - Idempotent per request: once verified, the request carries a
   *   non-enumerable Symbol marker and later calls return `true` without
   *   consuming the nonce again (JwtAuthGuard, RolesGuard and
   *   InternalAuthGuard may all run for the same internal route).
   * - Requests signed by the gateway are rejected: internal routes are never
   *   reachable through the public proxy (ADR-003).
   */
  async verifyIncomingRequest(req: InternalHttpRequest): Promise<boolean> {
    if (InternalAuthService.isVerified(req)) return true;

    const caller = this.getHeader(req.headers, INTERNAL_HEADER_SERVICE);
    const path = req.originalUrl ?? req.url ?? '';
    const pathname = path.split('?')[0];

    if (caller === GATEWAY_SERVICE_NAME) {
      this.logger.warn(`Internal route rejected: gateway-signed request ${req.method} ${pathname}`);
      return false;
    }

    const valid = await this.verifyRequest(req.method, path, canonicalBody(req.body), req.headers);
    if (!valid) {
      // Never log signature, nonce, query string or body.
      this.logger.warn(
        `Internal route rejected: missing/invalid/expired/replayed signature ${req.method} ${pathname} caller=${caller ?? '-'}`,
      );
      return false;
    }

    Object.defineProperty(req, INTERNAL_AUTH_VERIFIED, { value: true, enumerable: false });
    Object.defineProperty(req, INTERNAL_AUTH_CALLER, { value: caller, enumerable: false });
    return true;
  }

  /** True once `verifyIncomingRequest` has accepted this request object. */
  static isVerified(req: unknown): boolean {
    return typeof req === 'object' && req !== null
      && (req as Record<symbol, unknown>)[INTERNAL_AUTH_VERIFIED] === true;
  }

  /** The verified calling service of an internal request (for audit), else undefined. */
  static getCaller(req: unknown): string | undefined {
    if (!InternalAuthService.isVerified(req)) return undefined;
    const caller = (req as Record<symbol, unknown>)[INTERNAL_AUTH_CALLER];
    return typeof caller === 'string' ? caller : undefined;
  }

  async verifyRequest(
    method: string,
    path: string,
    body: string,
    headers: Record<string, string | string[] | undefined>,
  ): Promise<boolean> {
    const signature = this.getHeader(headers, INTERNAL_HEADER_SIGNATURE);
    const timestamp = this.getHeader(headers, INTERNAL_HEADER_TIMESTAMP);
    const service = this.getHeader(headers, INTERNAL_HEADER_SERVICE);
    const nonce = this.getHeader(headers, INTERNAL_HEADER_NONCE);

    if (!signature || !timestamp || !service || !nonce) return false;

    // Reject malformed, future-dated and older-than-SIGNATURE_MAX_AGE_MS timestamps
    if (!/^\d{1,16}$/.test(timestamp)) return false;
    const requestAge = Date.now() - Number(timestamp);
    if (isNaN(requestAge) || requestAge < 0 || requestAge > SIGNATURE_MAX_AGE_MS) return false;

    const payload = this.buildPayload(method, path, body, timestamp, nonce, service);
    const expected = this.computeHmac(payload);

    // Timing-safe comparison to prevent timing attacks
    let signatureValid: boolean;
    try {
      const a = Buffer.from(signature, 'hex');
      const b = Buffer.from(expected, 'hex');
      signatureValid = a.length === b.length && timingSafeEqual(a, b);
    } catch {
      signatureValid = false;
    }
    if (!signatureValid) return false;

    // Replay protection: a valid signature+timestamp alone does not stop a
    // captured request from being replayed again within SIGNATURE_MAX_AGE_MS.
    // Reject if this exact nonce has already been consumed in that window.
    return this.consumeNonceOnce(nonce);
  }

  // Uses Redis (shared across replicas) when PWT_MS_REDIS_URL is configured.
  // If Redis is not configured or unreachable, falls back to an in-process
  // nonce cache: replays to the same instance are still rejected, replays to
  // a different replica within the window are not (degraded, logged). The
  // HMAC signature and timestamp checks above always apply.
  private async consumeNonceOnce(nonce: string): Promise<boolean> {
    const redisUrl = this.config.get<string>('PWT_MS_REDIS_URL');
    if (!redisUrl) return this.consumeLocalNonce(nonce);

    const client = new Redis(redisUrl, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      connectTimeout: 1000,
      enableOfflineQueue: false,
    });

    try {
      await client.connect();
      const result = await client.set(
        `internal-auth:nonce:${nonce}`,
        '1',
        'PX',
        SIGNATURE_MAX_AGE_MS,
        'NX',
      );
      return result === 'OK';
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(`Nonce replay check degraded to in-process cache - Redis unavailable: ${message}`);
      return this.consumeLocalNonce(nonce);
    } finally {
      client.disconnect();
    }
  }

  private consumeLocalNonce(nonce: string): boolean {
    const now = Date.now();
    const expiry = this.localNonces.get(nonce);
    if (expiry !== undefined && expiry > now) return false;

    if (this.localNonces.size >= LOCAL_NONCE_CACHE_MAX) {
      this.localNonces.forEach((exp, key) => {
        if (exp <= now) this.localNonces.delete(key);
      });
      // Still full: evict the oldest insertions (Map preserves insertion order).
      while (this.localNonces.size >= LOCAL_NONCE_CACHE_MAX) {
        const oldest = this.localNonces.keys().next().value as string;
        this.localNonces.delete(oldest);
      }
    }
    this.localNonces.set(nonce, now + SIGNATURE_MAX_AGE_MS);
    return true;
  }

  private buildPayload(
    method: string,
    path: string,
    body: string,
    timestamp: string,
    nonce: string,
    service: string,
  ): string {
    return [method.toUpperCase(), path, body, timestamp, nonce, service].join('\n');
  }

  private computeHmac(payload: string): string {
    return createHmac('sha256', this.secret).update(payload).digest('hex');
  }

  private getHeader(
    headers: Record<string, string | string[] | undefined>,
    key: string,
  ): string | undefined {
    const v = headers[key];
    if (Array.isArray(v)) return v[0];
    return v;
  }
}
