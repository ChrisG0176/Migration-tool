import { Client, ConnectConfig } from 'ssh2';
import { SshCredentials } from '../credentials';
import { DiscoveryConnectionError, DiscoveryTimeoutError } from '../errors';
import { DiscoveredAsset } from './snmp.adapter';

export class SshAdapter {
  constructor(
    private readonly host: string,
    private readonly credentials: SshCredentials,
  ) {}

  async discover(): Promise<DiscoveredAsset> {
    return new Promise((resolve, reject) => {
      const conn = new Client();
      const timeout = this.credentials.timeout ?? 30000;

      const timer = setTimeout(() => {
        conn.destroy();
        reject(new DiscoveryTimeoutError('SSH connection timed out', this.host, timeout));
      }, timeout);

      conn.on('ready', () => {
        conn.exec(
          'uname -a; hostname -f; ip addr show 2>/dev/null | grep "inet " | grep -v 127.0.0.1 | head -1 | awk \'{print $2}\' | cut -d/ -f1',
          (err, stream) => {
            if (err) {
              clearTimeout(timer);
              conn.end();
              reject(new DiscoveryConnectionError(err.message, this.host, err));
              return;
            }

            let stdout = '';
            stream.on('data', (data: Buffer) => { stdout += data.toString(); });
            stream.stderr.on('data', () => {});
            stream.on('close', () => {
              clearTimeout(timer);
              conn.end();
              const lines = stdout.trim().split('\n');
              const sysDescr = lines[0] ?? '';
              const sysName = lines[1]?.trim() ?? this.host;
              const ipAddress = lines[2]?.trim() ?? this.host;
              resolve({ hostname: sysName, ipAddress, sysDescr, sysName, raw: { stdout } });
            });
          },
        );
      });

      conn.on('error', (err) => {
        clearTimeout(timer);
        reject(new DiscoveryConnectionError(err.message, this.host, err));
      });

      const config: ConnectConfig = {
        host: this.host,
        port: this.credentials.port ?? 22,
        username: this.credentials.username,
        readyTimeout: timeout,
      };
      if (this.credentials.password) config.password = this.credentials.password;
      if (this.credentials.privateKey) config.privateKey = this.credentials.privateKey;
      if (this.credentials.passphrase) config.passphrase = this.credentials.passphrase;

      conn.connect(config);
    });
  }
}
