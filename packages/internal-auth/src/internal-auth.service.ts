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
} from './internal-auth.constants';

export interface InternalAuthHeaders {
  [INTERNAL_HEADER_SIGNATURE]: string;
  [INTERNAL_HEADER_TIMESTAMP]: string;
  [INTERNAL_HEADER_SERVICE]: string;
  [INTERNAL_HEADER_NONCE]: string;
}

@Injectable()
export class InternalAuthService {
  private readonly logger = new Logger(InternalAuthService.name);
  private readonly secret: string;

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

    // Reject requests older than SIGNATURE_MAX_AGE_MS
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

  // Fails open (allows the request through) if Redis itself is unreachable -
  // the HMAC signature and timestamp checks above already happened and
  // passed; a Redis outage should degrade this specific replay-window
  // protection, not take down all service-to-service traffic.
  private async consumeNonceOnce(nonce: string): Promise<boolean> {
    const redisUrl = this.config.get<string>('PWT_MS_REDIS_URL');
    if (!redisUrl) return true;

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
      this.logger.warn(`Nonce replay check skipped - Redis unavailable: ${message}`);
      return true;
    } finally {
      client.disconnect();
    }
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
