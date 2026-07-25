// ProWinTech Migration Suite — discovery service — SSRF guard for scan targets
//
// Validates CreateScanDto.target before a scan job is ever queued (i.e. before
// any discovery adapter is wired to it). Enforces a protocol allowlist and
// rejects hostnames/literal IPs that resolve to loopback, RFC1918, link-local,
// multicast, broadcast, or other non-routable ranges, so a client cannot point
// this service's outbound scan at itself, the host's cloud metadata endpoint,
// or other infrastructure it should not reach.
//
// This is a syntactic check only (no DNS resolution): it does not protect
// against DNS-rebinding once a real discovery adapter is wired up (adapters
// currently do not exist for the scan-jobs queue — see scan.processor.ts). If
// live network adapters are wired to this field later, the adapters
// themselves must also pin/re-validate the resolved IP at connection time.
import net from 'node:net';
import {
  registerDecorator,
  ValidationOptions,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';

const ALLOWED_PROTOCOLS = new Set(['http:', 'https:', 'ldap:', 'ldaps:']);

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'metadata.google.internal',
]);

const BLOCKED_IPV4_CIDRS = [
  '0.0.0.0/8', // "this network"
  '10.0.0.0/8', // RFC1918
  '100.64.0.0/10', // CGNAT
  '127.0.0.0/8', // loopback
  '169.254.0.0/16', // link-local (includes cloud metadata 169.254.169.254)
  '172.16.0.0/12', // RFC1918
  '192.168.0.0/16', // RFC1918
  '224.0.0.0/4', // multicast
  '240.0.0.0/4', // reserved
];

function ipv4ToLong(ip: string): number {
  return (
    ip
      .split('.')
      .reduce((acc, octet) => (acc << 8) + (parseInt(octet, 10) & 0xff), 0) >>>
    0
  );
}

function isInCidr(ip: string, cidr: string): boolean {
  const [range, bitsStr] = cidr.split('/');
  const bits = parseInt(bitsStr, 10);
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (ipv4ToLong(ip) & mask) === (ipv4ToLong(range) & mask);
}

function isBlockedIpv4(ip: string): boolean {
  if (ip === '255.255.255.255') return true;
  return BLOCKED_IPV4_CIDRS.some((cidr) => isInCidr(ip, cidr));
}

function isBlockedIpv6(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (normalized === '::1' || normalized === '::') return true;
  if (normalized.startsWith('fe80:')) return true; // link-local
  if (normalized.startsWith('ff')) return true; // multicast
  if (normalized.startsWith('::ffff:')) {
    const v4 = normalized.slice('::ffff:'.length);
    if (net.isIPv4(v4)) return isBlockedIpv4(v4);
  }
  return false;
}

export function isBlockedIp(ip: string): boolean {
  if (net.isIPv4(ip)) return isBlockedIpv4(ip);
  if (net.isIPv6(ip)) return isBlockedIpv6(ip);
  return false;
}

export function extractHostAndProtocol(target: string): {
  host: string;
  protocol: string | null;
} {
  const trimmed = target.trim();

  if (trimmed.includes('://')) {
    const url = new URL(trimmed);
    return { host: url.hostname, protocol: url.protocol };
  }

  // Bracketed IPv6, with or without a trailing port: "[::1]" / "[::1]:9090".
  if (trimmed.startsWith('[')) {
    const closeIdx = trimmed.indexOf(']');
    if (closeIdx === -1) throw new Error('Malformed IPv6 target');
    return { host: trimmed.slice(1, closeIdx), protocol: null };
  }

  // Bare IPv6 (no brackets) — never try to split off a "port" here, colons
  // are part of the address itself.
  if (net.isIPv6(trimmed)) {
    return { host: trimmed, protocol: null };
  }

  const firstSlash = trimmed.indexOf('/');
  const beforeSlash = firstSlash === -1 ? trimmed : trimmed.slice(0, firstSlash);

  const colonIdx = beforeSlash.indexOf(':');
  if (colonIdx === -1) {
    return { host: beforeSlash, protocol: null };
  }

  const left = beforeSlash.slice(0, colonIdx);
  const right = beforeSlash.slice(colonIdx + 1);

  // "host:port" (numeric port, no scheme).
  if (/^\d+$/.test(right)) {
    return { host: left, protocol: null };
  }

  // A scheme without "//", e.g. "unix:/var/run/docker.sock", "mailto:x".
  if (/^[a-z][a-z0-9+.-]*$/i.test(left)) {
    return { host: right.replace(/^\/+/, '') || left, protocol: `${left.toLowerCase()}:` };
  }

  throw new Error('Malformed target');
}

@ValidatorConstraint({ name: 'isSafeDiscoveryTarget', async: false })
export class IsSafeDiscoveryTargetConstraint
  implements ValidatorConstraintInterface
{
  private lastError = 'Target is not a permitted scan destination';

  validate(value: unknown): boolean {
    if (typeof value !== 'string' || value.trim().length === 0) {
      this.lastError = 'Target must be a non-empty string';
      return false;
    }

    let host: string;
    let protocol: string | null;
    try {
      ({ host, protocol } = extractHostAndProtocol(value));
    } catch {
      this.lastError = 'Target must be a valid hostname, IP address, or URL';
      return false;
    }

    if (protocol && !ALLOWED_PROTOCOLS.has(protocol)) {
      this.lastError = `Protocol "${protocol}" is not permitted for discovery targets`;
      return false;
    }

    if (!host) {
      this.lastError = 'Target must include a hostname or IP address';
      return false;
    }

    const normalizedHost = host.toLowerCase();
    if (
      BLOCKED_HOSTNAMES.has(normalizedHost) ||
      normalizedHost.endsWith('.localhost')
    ) {
      this.lastError = `Host "${host}" is not a permitted scan destination`;
      return false;
    }

    if (net.isIP(host) && isBlockedIp(host)) {
      this.lastError = `IP address "${host}" is in a reserved/internal range and is not a permitted scan destination`;
      return false;
    }

    return true;
  }

  defaultMessage(): string {
    return this.lastError;
  }
}

export function IsSafeDiscoveryTarget(validationOptions?: ValidationOptions) {
  return function (object: object, propertyName: string): void {
    registerDecorator({
      target: object.constructor,
      propertyName,
      options: validationOptions,
      constraints: [],
      validator: IsSafeDiscoveryTargetConstraint,
    });
  };
}
