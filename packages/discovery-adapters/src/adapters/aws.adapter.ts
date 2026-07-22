// ProWinTech Migration Suite — @pwt-ms/discovery-adapters — AWS EC2 adapter
import { EC2Client, DescribeInstancesCommand, type DescribeInstancesCommandOutput } from '@aws-sdk/client-ec2';
import type { Asset } from '@pwt-ms/types';
import type { AwsCredentials } from '../credentials';
import { DiscoveryConnectionError, DiscoveryAuthError } from '../errors';

export class AwsAdapter {
  constructor(
    private readonly creds: AwsCredentials,
    private readonly logger: (msg: string) => void = () => undefined,
  ) {}

  async discover(): Promise<Asset[]> {
    this.logger(`AWS: starting EC2 discovery in region ${this.creds.region}`);

    const ec2 = new EC2Client({
      region: this.creds.region,
      credentials: {
        accessKeyId:     this.creds.accessKeyId,
        secretAccessKey: this.creds.secretAccessKey,
      },
    });

    let response: DescribeInstancesCommandOutput;
    try {
      response = await ec2.send(new DescribeInstancesCommand({})) as DescribeInstancesCommandOutput;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/auth|credential|access denied|invalid/i.test(msg)) {
        throw new DiscoveryAuthError(`AWS auth error: ${msg}`);
      }
      throw new DiscoveryConnectionError(`AWS DescribeInstances failed: ${msg}`, `ec2.${this.creds.region}.amazonaws.com`);
    }

    const assets: Asset[] = [];

    for (const reservation of response.Reservations ?? []) {
      for (const instance of reservation.Instances ?? []) {
        const nameTag  = instance.Tags?.find((t) => t.Key === 'Name')?.Value;
        const hostname = nameTag ?? instance.PrivateDnsName ?? instance.InstanceId ?? 'unknown';
        const ip       = instance.PrivateIpAddress ?? '';

        assets.push({
          id:              crypto.randomUUID(),
          projectId:       '',
          hostname,
          ipAddress:       ip,
          assetType:       'cloud-vm',
          discoverySource: 'aws',
          metadata: {
            instanceId:    instance.InstanceId,
            instanceType:  instance.InstanceType,
            state:         instance.State?.Name,
            publicIp:      instance.PublicIpAddress,
            imageId:       instance.ImageId,
            region:        this.creds.region,
            tags:          Object.fromEntries((instance.Tags ?? []).map((t) => [t.Key, t.Value])),
          },
          tags:      [],
          createdAt: new Date(),
          updatedAt: new Date(),
        });
      }
    }

    this.logger(`AWS: discovered ${assets.length} EC2 instances`);
    return assets;
  }
}
