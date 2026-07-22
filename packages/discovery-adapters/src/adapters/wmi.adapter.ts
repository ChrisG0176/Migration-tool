import { Client } from 'ssh2';
import { SshAdapter } from './ssh.adapter';
import { DiscoveredAsset } from './snmp.adapter';
import { WmiCredentials } from '../credentials';
import { DiscoveryParseError } from '../errors';

export class WmiAdapter {
  constructor(
    private readonly host: string,
    private readonly credentials: WmiCredentials,
  ) {}

  async discover(): Promise<DiscoveredAsset> {
    const qualifiedUsername = this.credentials.domain
      ? `${this.credentials.domain}\\${this.credentials.username}`
      : this.credentials.username;

    const sshAdapter = new SshAdapter(this.host, {
      username: qualifiedUsername,
      password: this.credentials.password,
    });

    const baseResult = await sshAdapter.discover();

    try {
      const wmiResult = await new Promise<string>((resolve) => {
        const conn = new Client();
        conn.on('ready', () => {
          conn.exec(
            'powershell -Command "Get-WmiObject Win32_ComputerSystem | Select-Object Name,Domain,TotalPhysicalMemory | ConvertTo-Json"',
            (err, stream) => {
              if (err) {
                conn.end();
                resolve('');
                return;
              }
              let out = '';
              stream.on('data', (d: Buffer) => { out += d.toString(); });
              stream.stderr.on('data', () => {});
              stream.on('close', () => { conn.end(); resolve(out); });
            },
          );
        });
        conn.on('error', () => resolve(''));
        conn.connect({
          host: this.host,
          port: 22,
          username: qualifiedUsername,
          password: this.credentials.password,
        });
      });

      if (wmiResult) {
        const parsed = JSON.parse(wmiResult) as { Name?: string; Domain?: string };
        return {
          ...baseResult,
          hostname: parsed.Name ?? baseResult.hostname,
          sysDescr: `Windows${parsed.Domain ? ` (${parsed.Domain})` : ''}`,
          sysName: parsed.Name ?? baseResult.sysName,
        };
      }
    } catch (err) {
      if (err instanceof SyntaxError) {
        throw new DiscoveryParseError('Failed to parse WMI JSON output', err);
      }
    }

    return baseResult;
  }
}
