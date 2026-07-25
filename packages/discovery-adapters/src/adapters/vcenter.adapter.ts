import fetch, { Response, RequestInit } from 'node-fetch';
import https from 'https';
import { VcenterCredentials } from '../credentials';
import { DiscoveryConnectionError, DiscoveryAuthError, DiscoveryTimeoutError } from '../errors';

export interface VcenterVm {
  vm: string;
  name: string;
  power_state: string;
  num_cpu: number;
  memory_size_MiB: number;
}

const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_RETRIES = 3;
const BASE_BACKOFF_MS = 500;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

export class VcenterAdapter {
  private readonly baseUrl: string;
  private readonly agent: https.Agent;
  private readonly timeoutMs: number;

  constructor(private readonly credentials: VcenterCredentials) {
    const port = credentials.port ?? 443;
    this.baseUrl = `https://${credentials.host}:${port}`;
    this.agent = new https.Agent({ rejectUnauthorized: !credentials.ignoreSslErrors });
    this.timeoutMs = credentials.timeout ?? DEFAULT_TIMEOUT_MS;
  }

  // Retries transient network failures, timeouts, 429s and 5xx with
  // exponential backoff. 401 (bad credentials) and other 4xx are not
  // retried — those never succeed on retry.
  private async fetchWithRetry(url: string, init: RequestInit): Promise<Response> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      try {
        const res = await fetch(url, { ...init, agent: this.agent, signal: controller.signal });

        if (!res.ok && isRetryableStatus(res.status) && attempt < MAX_RETRIES) {
          lastError = new DiscoveryConnectionError(
            `vCenter request failed: ${res.status}`,
            this.credentials.host,
          );
          await sleep(BASE_BACKOFF_MS * 2 ** attempt);
          continue;
        }

        return res;
      } catch (err) {
        const isAbort = err instanceof Error && err.name === 'AbortError';
        lastError = isAbort
          ? new DiscoveryTimeoutError(
              `vCenter request timed out after ${this.timeoutMs}ms`,
              this.credentials.host,
              this.timeoutMs,
            )
          : err;

        if (attempt < MAX_RETRIES) {
          await sleep(BASE_BACKOFF_MS * 2 ** attempt);
          continue;
        }
        throw lastError;
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastError instanceof Error
      ? lastError
      : new DiscoveryConnectionError('vCenter request failed', this.credentials.host);
  }

  private async getSessionToken(): Promise<string> {
    const authHeader =
      'Basic ' +
      Buffer.from(`${this.credentials.username}:${this.credentials.password}`).toString('base64');

    const res = await this.fetchWithRetry(`${this.baseUrl}/api/session`, {
      method: 'POST',
      headers: { Authorization: authHeader },
    });

    if (res.status === 401) {
      throw new DiscoveryAuthError('Invalid vCenter credentials', this.credentials.host);
    }
    if (!res.ok) {
      throw new DiscoveryConnectionError(
        `vCenter session creation failed: ${res.status}`,
        this.credentials.host,
      );
    }
    const token = await res.json();
    return String(token);
  }

  async discoverVms(): Promise<VcenterVm[]> {
    try {
      const token = await this.getSessionToken();
      const res = await this.fetchWithRetry(`${this.baseUrl}/api/vcenter/vm`, {
        headers: { 'vmware-api-session-id': token },
      });

      if (!res.ok) {
        throw new DiscoveryConnectionError(
          `vCenter VM list failed: ${res.status}`,
          this.credentials.host,
        );
      }

      return (await res.json()) as VcenterVm[];
    } catch (err) {
      if (
        err instanceof DiscoveryConnectionError ||
        err instanceof DiscoveryAuthError ||
        err instanceof DiscoveryTimeoutError
      ) {
        throw err;
      }
      throw new DiscoveryConnectionError(
        err instanceof Error ? err.message : String(err),
        this.credentials.host,
        err,
      );
    }
  }
}
