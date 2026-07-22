import fetch from 'node-fetch';
import https from 'https';
import { VcenterCredentials } from '../credentials';
import { DiscoveryConnectionError, DiscoveryAuthError } from '../errors';

export interface VcenterVm {
  vm: string;
  name: string;
  power_state: string;
  num_cpu: number;
  memory_size_MiB: number;
}

export class VcenterAdapter {
  private readonly baseUrl: string;
  private readonly agent: https.Agent;

  constructor(private readonly credentials: VcenterCredentials) {
    const port = credentials.port ?? 443;
    this.baseUrl = `https://${credentials.host}:${port}`;
    this.agent = new https.Agent({ rejectUnauthorized: !credentials.ignoreSslErrors });
  }

  private async getSessionToken(): Promise<string> {
    const authHeader =
      'Basic ' +
      Buffer.from(`${this.credentials.username}:${this.credentials.password}`).toString('base64');

    const res = await fetch(`${this.baseUrl}/api/session`, {
      method: 'POST',
      headers: { Authorization: authHeader },
      agent: this.agent,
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
      const res = await fetch(`${this.baseUrl}/api/vcenter/vm`, {
        headers: { 'vmware-api-session-id': token },
        agent: this.agent,
      });

      if (!res.ok) {
        throw new DiscoveryConnectionError(
          `vCenter VM list failed: ${res.status}`,
          this.credentials.host,
        );
      }

      return (await res.json()) as VcenterVm[];
    } catch (err) {
      if (err instanceof DiscoveryConnectionError || err instanceof DiscoveryAuthError) throw err;
      throw new DiscoveryConnectionError(
        err instanceof Error ? err.message : String(err),
        this.credentials.host,
        err,
      );
    }
  }
}
