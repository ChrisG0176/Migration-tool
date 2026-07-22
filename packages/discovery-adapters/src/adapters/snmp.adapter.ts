import * as snmp from 'net-snmp';
import { SnmpCredentials } from '../credentials';
import { DiscoveryConnectionError, DiscoveryTimeoutError } from '../errors';

export interface DiscoveredAsset {
  hostname: string;
  ipAddress: string;
  sysDescr: string;
  sysName: string;
  raw: Record<string, unknown>;
}

const SYS_DESCR_OID = '1.3.6.1.2.1.1.1.0';
const SYS_NAME_OID = '1.3.6.1.2.1.1.5.0';

export class SnmpAdapter {
  constructor(
    private readonly host: string,
    private readonly credentials: SnmpCredentials,
  ) {}

  async discover(): Promise<DiscoveredAsset> {
    return new Promise((resolve, reject) => {
      const session = snmp.createSession(this.host, this.credentials.community, {
        version:
          this.credentials.version === '1'
            ? snmp.Version1
            : this.credentials.version === '2c'
              ? snmp.Version2c
              : snmp.Version3,
        timeout: this.credentials.timeout ?? 30000,
        port: this.credentials.port ?? 161,
      });

      session.get([SYS_DESCR_OID, SYS_NAME_OID], (error: Error | null, varbinds: snmp.Varbind[]) => {
        session.close();
        if (error) {
          if (error.message?.includes('timeout')) {
            reject(new DiscoveryTimeoutError(error.message, this.host, this.credentials.timeout ?? 30000));
          } else {
            reject(new DiscoveryConnectionError(error.message, this.host, error));
          }
          return;
        }

        const sysDescr = snmp.isVarbindError(varbinds[0]) ? '' : String(varbinds[0].value);
        const sysName = snmp.isVarbindError(varbinds[1]) ? '' : String(varbinds[1].value);

        resolve({
          hostname: sysName || this.host,
          ipAddress: this.host,
          sysDescr,
          sysName,
          raw: { [SYS_DESCR_OID]: varbinds[0]?.value, [SYS_NAME_OID]: varbinds[1]?.value },
        });
      });
    });
  }
}
