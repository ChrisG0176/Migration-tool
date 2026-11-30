/**
 * Inventory target policy (M2-05, IMPLEMENTATION_PLAN.md §4b).
 *
 * Registered inventory targets (physical servers, and Hyper-V hosts from M2-08) live on private
 * networks, so RFC 1918 / ULA ranges are allowed. What is refused is everything that would let a
 * user point the platform at itself or at cloud metadata endpoints:
 * loopback, unspecified, link-local (incl. 169.254.169.254), multicast, broadcast and 'localhost'.
 *
 * `checkTargetAddress()` is the syntactic check used at registration (400 on failure).
 * `resolveAllowedTarget()` runs right before connecting: it resolves the name and refuses the
 * connection when ANY resolved address is forbidden (protects against names that point inwards).
 * The resolver is injectable so tests never touch real DNS.
 */
import { isIP } from 'net';
import { promises as dns } from 'dns';
import { DiscoveryConnectionError } from './errors';

export type TargetResolver = (hostname: string) => Promise<string[]>;

export interface TargetPolicyOptions {
  resolver?: TargetResolver;
  /** Development only (PWT_MS_INVENTORY_ALLOW_LOOPBACK=true): allow 127.0.0.0/8 and ::1. */
  allowLoopback?: boolean;
}

export type TargetVerdict = { ok: true } | { ok: false; reason: string };

const HOSTNAME_RE = /^(?=.{1,253}$)(?!-)[A-Za-z0-9-]{1,63}(?<!-)(\.(?!-)[A-Za-z0-9-]{1,63}(?<!-))*\.?$/;

const defaultResolver: TargetResolver = async (hostname) => {
  const res = await dns.lookup(hostname, { all: true, verbatim: true });
  return res.map((r) => r.address);
};

function ipv4ToInt(ip: string): number {
  return ip.split('.').reduce((acc, o) => (acc << 8) + Number(o), 0) >>> 0;
}

function inV4(ip: string, cidr: string): boolean {
  const [base, bitsS] = cidr.split('/');
  const bits = Number(bitsS);
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(base) & mask);
}

/** Expands an IPv6 literal to 8 hextets (lower-case), or null when it is not parseable. */
function expandV6(ip: string): number[] | null {
  let s = ip.toLowerCase();
  const zone = s.indexOf('%');
  if (zone >= 0) s = s.slice(0, zone);
  // Embedded IPv4 tail (::ffff:10.0.0.1).
  const v4 = s.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (v4) {
    const n = ipv4ToInt(v4[2]);
    s = `${v4[1]}${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  if (fill < 0) return null;
  const parts = [...head, ...Array(fill).fill('0'), ...tail];
  if (parts.length !== 8) return null;
  const nums = parts.map((p) => parseInt(p, 16));
  return nums.some((n) => Number.isNaN(n) || n < 0 || n > 0xffff) ? null : nums;
}

/** Classifies one IP literal. */
export function classifyTargetIp(ip: string, opts: { allowLoopback?: boolean } = {}): TargetVerdict {
  const fam = isIP(ip);
  if (fam === 4) {
    if (inV4(ip, '0.0.0.0/8')) return { ok: false, reason: 'unspecified address' };
    if (inV4(ip, '127.0.0.0/8')) return opts.allowLoopback ? { ok: true } : { ok: false, reason: 'loopback address' };
    if (inV4(ip, '169.254.0.0/16')) return { ok: false, reason: 'link-local / metadata address' };
    if (inV4(ip, '224.0.0.0/4')) return { ok: false, reason: 'multicast address' };
    if (ip === '255.255.255.255') return { ok: false, reason: 'broadcast address' };
    return { ok: true };
  }
  if (fam === 6) {
    const h = expandV6(ip);
    if (!h) return { ok: false, reason: 'unparseable IPv6 address' };
    // IPv4-mapped (::ffff:a.b.c.d) and IPv4-compatible forms: judge the embedded IPv4.
    if (h.slice(0, 5).every((x) => x === 0) && (h[5] === 0xffff || h[5] === 0) && !(h[5] === 0 && h[6] === 0)) {
      const v4 = `${h[6] >>> 8}.${h[6] & 0xff}.${h[7] >>> 8}.${h[7] & 0xff}`;
      return classifyTargetIp(v4, opts);
    }
    if (h.every((x) => x === 0)) return { ok: false, reason: 'unspecified address' };
    if (h.slice(0, 7).every((x) => x === 0) && h[7] === 1) {
      return opts.allowLoopback ? { ok: true } : { ok: false, reason: 'loopback address' };
    }
    if ((h[0] & 0xffc0) === 0xfe80) return { ok: false, reason: 'link-local address' };
    if ((h[0] & 0xff00) === 0xff00) return { ok: false, reason: 'multicast address' };
    return { ok: true };
  }
  return { ok: false, reason: 'not an IP address' };
}

/** Syntactic check of a registered address (hostname, FQDN or IP literal). No DNS. */
export function checkTargetAddress(address: string, opts: { allowLoopback?: boolean } = {}): TargetVerdict {
  const a = (address ?? '').trim();
  if (!a) return { ok: false, reason: 'address is empty' };
  if (a.length > 255) return { ok: false, reason: 'address is too long' };
  const literal = a.startsWith('[') && a.endsWith(']') ? a.slice(1, -1) : a;
  if (isIP(literal)) return classifyTargetIp(literal, opts);
  if (!HOSTNAME_RE.test(a)) return { ok: false, reason: 'not a valid hostname or IP address' };
  const lower = a.toLowerCase().replace(/\.$/, '');
  if (lower === 'localhost' || lower.endsWith('.localhost')) {
    return opts.allowLoopback ? { ok: true } : { ok: false, reason: 'localhost is not a permitted target' };
  }
  return { ok: true };
}

/**
 * Resolves `address` and refuses it when it, or any address it resolves to, is forbidden.
 * Throws DiscoveryConnectionError (errorType 'connection') so callers map it like an unreachable host.
 */
export async function resolveAllowedTarget(
  address: string,
  opts: TargetPolicyOptions = {},
): Promise<{ address: string; resolvedIps: string[] }> {
  const syntax = checkTargetAddress(address, opts);
  if (!syntax.ok) throw new DiscoveryConnectionError(`Target refused by policy: ${syntax.reason}`, address);
  const literal = address.startsWith('[') && address.endsWith(']') ? address.slice(1, -1) : address;
  if (isIP(literal)) return { address, resolvedIps: [literal] };
  let ips: string[];
  try {
    ips = await (opts.resolver ?? defaultResolver)(address);
  } catch (err) {
    throw new DiscoveryConnectionError(`Name resolution failed for ${address}`, address, err as Error);
  }
  if (ips.length === 0) throw new DiscoveryConnectionError(`Name resolution returned no address for ${address}`, address);
  for (const ip of ips) {
    const v = classifyTargetIp(ip, opts);
    if (!v.ok) throw new DiscoveryConnectionError(`Target refused by policy: ${address} resolves to a ${v.reason}`, address);
  }
  return { address, resolvedIps: ips };
}
