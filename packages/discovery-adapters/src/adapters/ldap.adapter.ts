// ProWinTech Migration Suite — @pwt-ms/discovery-adapters — LDAP adapter
import * as ldap from 'ldapjs';
import type { Asset } from '@pwt-ms/types';
import type { LdapCredentials } from '../credentials';
import { DiscoveryConnectionError, DiscoveryAuthError, DiscoveryTimeoutError } from '../errors';

const TIMEOUT_MS = 30_000;

function parseDomainFromDn(dn: string): string {
  const parts = dn.split(',').filter((p) => p.trim().toLowerCase().startsWith('dc='));
  return parts.map((p) => p.split('=')[1]).join('.') || 'unknown';
}

function getAttr(entry: ldap.SearchEntry, name: string): string | undefined {
  // ldapjs v3+ uses attributes array; fall back to legacy .object if available
  const attrs = (entry as unknown as { attributes: Array<{ type: string; values: string[] }> }).attributes;
  if (attrs) {
    return attrs.find((a) => a.type === name)?.values?.[0];
  }
  const obj = (entry as unknown as { object: Record<string, unknown> }).object;
  if (obj) {
    const v = obj[name];
    return Array.isArray(v) ? String(v[0]) : v != null ? String(v) : undefined;
  }
  return undefined;
}

export class LdapAdapter {
  constructor(
    private readonly creds: LdapCredentials,
    private readonly logger: (msg: string) => void = () => undefined,
  ) {}

  async discover(): Promise<Asset[]> {
    const url = this.creds.url;
    this.logger(`LDAP: connecting to ${url}`);

    const client = ldap.createClient({ url, connectTimeout: TIMEOUT_MS, timeout: TIMEOUT_MS });

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        client.destroy();
        reject(new DiscoveryTimeoutError(`LDAP bind timeout`, url, TIMEOUT_MS));
      }, TIMEOUT_MS);

      client.bind(this.creds.bindDn, this.creds.bindPassword, (err) => {
        clearTimeout(timer);
        if (err) {
          client.destroy();
          if (err.name === 'InvalidCredentialsError') {
            reject(new DiscoveryAuthError(`LDAP auth failed: ${err.message}`, url));
          } else {
            reject(new DiscoveryConnectionError(err.message, url));
          }
          return;
        }
        resolve();
      });
    });

    this.logger(`LDAP: bound successfully, searching for computers`);

    const assets: Asset[] = await new Promise((resolve, reject) => {
      const results: Asset[] = [];
      const timer = setTimeout(() => {
        client.destroy();
        reject(new DiscoveryTimeoutError(`LDAP search timeout`, url, TIMEOUT_MS));
      }, TIMEOUT_MS);

      client.search(
        this.creds.searchBase,
        {
          filter: '(&(objectClass=computer))',
          scope:  'sub',
          attributes: ['cn', 'dNSHostName', 'operatingSystem', 'description'],
        },
        (err, res) => {
          if (err) {
            clearTimeout(timer);
            reject(new DiscoveryConnectionError(`LDAP search error: ${err.message}`, url));
            return;
          }

          res.on('searchEntry', (entry) => {
            const cn     = getAttr(entry, 'cn') ?? 'unknown';
            const dns    = getAttr(entry, 'dNSHostName');
            const os     = getAttr(entry, 'operatingSystem') ?? '';
            const domain = parseDomainFromDn(
              (entry as unknown as { objectName?: string }).objectName ?? '',
            );

            results.push({
              id:              crypto.randomUUID(),
              projectId:       '',
              hostname:        dns ?? cn,
              ipAddress:       '',
              assetType:       'server-windows',
              discoverySource: 'ldap',
              metadata:        { cn, domain, operatingSystem: os },
              tags:            [],
              createdAt:       new Date(),
              updatedAt:       new Date(),
            });
          });

          res.on('error', (searchErr) => {
            clearTimeout(timer);
            reject(new DiscoveryConnectionError(`LDAP result error: ${searchErr.message}`, url));
          });

          res.on('end', () => {
            clearTimeout(timer);
            resolve(results);
          });
        },
      );
    });

    client.unbind();
    this.logger(`LDAP: discovered ${assets.length} computer accounts`);
    return assets;
  }
}
