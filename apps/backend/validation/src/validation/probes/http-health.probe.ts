import { Injectable } from '@nestjs/common';
import type { ValidationProbeResult } from './validation-probe.registry';
import type { MigrationValidationEntity } from '../entities/migration-validation.entity';

interface HttpHealthConfig {
  url: string;
  method?: 'GET' | 'HEAD';
  timeoutMs?: number;
  expectedStatus?: number;
}

/** A read-only health probe whose hosts must be explicitly allowlisted. */
@Injectable()
export class HttpHealthProbe {
  constructor(
    private readonly fetchImpl: typeof fetch = globalThis.fetch,
    private readonly allowedHosts = (process.env.PWT_MS_VALIDATION_HTTP_ALLOWLIST ?? '')
      .split(',').map((host) => host.trim().toLowerCase()).filter(Boolean),
  ) {}

  async run(validation: MigrationValidationEntity): Promise<ValidationProbeResult> {
    const config = validation.probeConfig as HttpHealthConfig | undefined;
    if (config?.url === undefined || config.url === '') return this.skipped('http-probe-config-missing', 'Not performed: HTTP probe configuration is missing.');

    let url: URL;
    try { url = new URL(config.url); } catch { return this.skipped('http-probe-url-invalid', 'Not performed: HTTP probe URL is invalid.'); }
    if (url.protocol !== 'https:') return this.skipped('http-probe-https-required', 'Not performed: HTTP probes require HTTPS.');
    if (!this.allowedHosts.includes(url.hostname.toLowerCase())) {
      return this.skipped('http-probe-host-not-allowlisted', 'Not performed: HTTP probe host is not allowlisted.');
    }

    const expectedStatus = config.expectedStatus ?? 200;
    const timeoutMs = config.timeoutMs ?? 5000;
    const method = config.method ?? 'GET';
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const startedAt = Date.now();
    try {
      const response = await this.fetchImpl(url, { method, redirect: 'error', signal: controller.signal });
      const elapsedMs = Date.now() - startedAt;
      const evidence = { probe: 'http-health', host: url.hostname, method, status: response.status, expectedStatus, elapsedMs };
      return response.status === expectedStatus
        ? { status: 'passed', result: `HTTP health probe returned ${response.status}.`, evidence }
        : { status: 'failed', result: `HTTP health probe returned ${response.status}; expected ${expectedStatus}.`, evidence };
    } finally {
      clearTimeout(timer);
    }
  }

  private skipped(reason: string, result: string): ValidationProbeResult {
    return { status: 'skipped', result, evidence: { probe: 'http-health', reason, probeImplemented: true } };
  }
}
