import { parseStringPromise } from 'xml2js';
import { DiscoveryParseError } from '../errors';

export interface NmapHost {
  hostname: string;
  ipAddress: string;
  state: string;
  openPorts: number[];
  osMatch?: string;
}

export class NmapXmlImporter {
  static async parse(xml: string): Promise<NmapHost[]> {
    let parsed: Record<string, unknown>;
    try {
      parsed = await parseStringPromise(xml);
    } catch (err) {
      throw new DiscoveryParseError('Failed to parse Nmap XML', err);
    }

    const nmaprun = parsed['nmaprun'] as Record<string, unknown>;
    if (!nmaprun) return [];

    const hosts = (nmaprun['host'] as unknown[]) ?? [];
    return hosts.map((h) => {
      const host = h as Record<string, unknown[]>;

      const addresses = (host['address'] ?? []) as Array<Record<string, Record<string, string>>>;
      const ipv4 = addresses.find((a) => a['$']?.['addrtype'] === 'ipv4');
      const ipAddress = ipv4?.['$']?.['addr'] ?? '';

      const hostnamesEl = (host['hostnames'] ?? []) as Array<Record<string, Array<Record<string, Record<string, string>>>>>;
      const firstHostname = hostnamesEl[0]?.['hostname']?.[0]?.['$']?.['name'] ?? ipAddress;

      const statusEl = (host['status'] ?? []) as Array<Record<string, Record<string, string>>>;
      const state = statusEl[0]?.['$']?.['state'] ?? 'unknown';

      const portsEl = (host['ports'] ?? []) as Array<Record<string, Array<Record<string, unknown[]>>>>;
      const portList = portsEl[0]?.['port'] ?? [];
      const openPorts = portList
        .filter((p) => {
          const portStates = p['state'] as Array<Record<string, Record<string, string>>>;
          return portStates?.[0]?.['$']?.['state'] === 'open';
        })
        .map((p) => {
          const portAttrs = p['$'] as unknown as Record<string, string>;
          return parseInt(portAttrs['portid'] ?? '0', 10);
        })
        .filter((n) => n > 0);

      const osEl = (host['os'] ?? []) as Array<Record<string, Array<Record<string, Record<string, string>>>>>;
      const osMatch = osEl[0]?.['osmatch']?.[0]?.['$']?.['name'];

      return { hostname: firstHostname, ipAddress, state, openPorts, osMatch };
    });
  }
}
