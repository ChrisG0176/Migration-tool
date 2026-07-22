// ProWinTech Migration Suite — @pwt-ms/discovery-adapters — Azure adapter
import { ClientSecretCredential } from '@azure/identity';
import { ResourceGraphClient } from '@azure/arm-resourcegraph';
import type { Asset } from '@pwt-ms/types';
import type { AzureCredentials } from '../credentials';
import { DiscoveryConnectionError, DiscoveryAuthError } from '../errors';

const VM_QUERY =
  "Resources | where type =~ 'microsoft.compute/virtualmachines' | project name, location, properties, id";

export class AzureAdapter {
  constructor(
    private readonly creds: AzureCredentials,
    private readonly logger: (msg: string) => void = () => undefined,
  ) {}

  async discover(): Promise<Asset[]> {
    this.logger(`Azure: starting discovery for subscription ${this.creds.subscriptionId}`);

    let credential: ClientSecretCredential;
    try {
      credential = new ClientSecretCredential(
        this.creds.tenantId,
        this.creds.clientId,
        this.creds.clientSecret,
      );
    } catch (err) {
      throw new DiscoveryAuthError(`Azure credential init failed: ${String(err)}`);
    }

    const client = new ResourceGraphClient(credential);

    let response: Awaited<ReturnType<ResourceGraphClient['resources']>>;
    try {
      response = await client.resources(
        { query: VM_QUERY, subscriptions: [this.creds.subscriptionId] },
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/auth|token|credential|forbidden|unauthorized/i.test(msg)) {
        throw new DiscoveryAuthError(`Azure auth error: ${msg}`);
      }
      throw new DiscoveryConnectionError(`Azure query failed: ${msg}`, 'management.azure.com');
    }

    const rows = (response.data as Record<string, unknown>[]) ?? [];
    this.logger(`Azure: found ${rows.length} virtual machines`);

    return rows.map((vm) => {
      const props   = (vm['properties'] as Record<string, unknown>) ?? {};
      const network = (props['networkProfile'] as Record<string, unknown>) ?? {};
      const nicRefs = (network['networkInterfaces'] as { id?: string }[]) ?? [];

      return {
        id:              crypto.randomUUID(),
        projectId:       '',
        hostname:        String(vm['name'] ?? 'unknown'),
        ipAddress:       '',
        assetType:       'cloud-vm' as const,
        discoverySource: 'azure' as const,
        metadata: {
          azureId:   vm['id'],
          location:  vm['location'],
          nicRefs:   nicRefs.map((n) => n.id),
          osProfile: props['osProfile'],
        },
        tags:      [],
        createdAt: new Date(),
        updatedAt: new Date(),
      };
    });
  }
}
