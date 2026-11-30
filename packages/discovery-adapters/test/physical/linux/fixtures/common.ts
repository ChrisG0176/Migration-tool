/**
 * SYNTHETIC command outputs shared by the Linux inventory fixtures.
 *
 * Nothing here was captured from a real machine. The formats follow the documented output of the
 * tools (util-linux, iproute2, systemd, lvm2, mdadm) for the versions each distribution ships, but
 * serial numbers, WWNs, MACs, addresses and host names are invented. M2-07 lab verification
 * confirms the parsers against real hosts.
 */
import type { SectionOut } from '../helpers/fake-linux-client';

export const ok = (stdout: string): SectionOut => ({ stdout, rc: 0 });
export const fail = (rc: number, stderr: string, stdout = ''): SectionOut => ({ stdout, stderr, rc });
export const missing = (tool: string): SectionOut => ({ rc: 127, stderr: `bash: ${tool}: command not found` });

export const uname = (kernel: string, arch = 'x86_64', sysname = 'Linux'): SectionOut => ok(`${sysname}\n${kernel}\n${arch}\n`);
export const id = (uid: number, user: string): SectionOut => ok(`${uid}\n${user}\n`);

export function osRelease(fields: Record<string, string>): SectionOut {
  return ok(Object.entries(fields).map(([k, v]) => `${k}="${v}"`).join('\n') + '\n');
}

/** Two /proc/stat samples, 1 s apart: 450 jiffies elapsed, 300 idle → 33.3 % CPU. */
export const util = (btime: number, epoch: number): SectionOut =>
  ok(`cpu  1000 0 500 8000 100 0 50 0 0 0\nbtime ${btime}\n${epoch}\ncpu  1100 0 550 8300 100 0 50 0 0 0\n`);

export const meminfo = (totalKb: number, availableKb: number | null): SectionOut =>
  ok(
    `MemTotal:       ${totalKb} kB\nMemFree:         1024000 kB\n` +
      (availableKb === null ? '' : `MemAvailable:   ${availableKb} kB\n`) +
      'Buffers:          204800 kB\nCached:          2048000 kB\n',
  );

/** /sys/class/dmi/id read loop. serial 'denied' = file exists but is root-only (normal for non-root). */
export const dmi = (vendor: string, product: string, serial: string | 'denied'): SectionOut =>
  ok(`sys_vendor=${vendor}\nproduct_name=${product}\n` + (serial === 'denied' ? 'product_serial!denied\n' : `product_serial=${serial}\n`));

/** lscpu -J, util-linux ≥ 2.38 (nested children, numbers as strings). */
export function lscpuJsonNested(model: string, sockets: number, coresPerSocket: number, threads: number, hypervisor?: string): SectionOut {
  const cpus = sockets * coresPerSocket * threads;
  return ok(
    JSON.stringify(
      {
        lscpu: [
          { field: 'Architecture:', data: 'x86_64', children: [{ field: 'CPU op-mode(s):', data: '32-bit, 64-bit' }] },
          { field: 'CPU(s):', data: String(cpus), children: [{ field: 'On-line CPU(s) list:', data: `0-${cpus - 1}` }] },
          {
            field: 'Vendor ID:',
            data: 'GenuineIntel',
            children: [
              {
                field: 'Model name:',
                data: model,
                children: [
                  { field: 'Thread(s) per core:', data: String(threads) },
                  { field: 'Core(s) per socket:', data: String(coresPerSocket) },
                  { field: 'Socket(s):', data: String(sockets) },
                ],
              },
            ],
          },
          ...(hypervisor ? [{ field: 'Virtualization features:', data: null, children: [{ field: 'Hypervisor vendor:', data: hypervisor }] }] : []),
        ],
      },
      null,
      3,
    ) + '\n',
  );
}

/** lscpu -J, util-linux 2.32–2.37 (flat list). */
export function lscpuJsonFlat(model: string, sockets: number, coresPerSocket: number, threads: number): SectionOut {
  const cpus = sockets * coresPerSocket * threads;
  return ok(
    JSON.stringify({
      lscpu: [
        { field: 'Architecture:', data: 'x86_64' },
        { field: 'CPU(s):', data: String(cpus) },
        { field: 'Thread(s) per core:', data: String(threads) },
        { field: 'Core(s) per socket:', data: String(coresPerSocket) },
        { field: 'Socket(s):', data: String(sockets) },
        { field: 'Model name:', data: model },
      ],
    }) + '\n',
  );
}

/** lscpu without JSON support: `lscpu -J` fails, the fallback prints the plain table. */
export function lscpuPlain(model: string, sockets: number, coresPerSocket: number, threads: number): SectionOut {
  const cpus = sockets * coresPerSocket * threads;
  return {
    rc: 0,
    stderr: "lscpu: invalid option -- 'J'\nTry 'lscpu --help' for more information.",
    stdout:
      `Architecture:          x86_64\nCPU op-mode(s):        32-bit, 64-bit\nCPU(s):                ${cpus}\n` +
      `Thread(s) per core:    ${threads}\nCore(s) per socket:    ${coresPerSocket}\nSocket(s):             ${sockets}\n` +
      `Model name:            ${model}\n`,
  };
}

export const virtNone = (): SectionOut => ({ stdout: 'none\n', rc: 1 });
export const virt = (kind: string): SectionOut => ok(`${kind}\n`);
export const efi = (mode: 'uefi' | 'bios'): SectionOut => ok(`${mode}\n`);
export const mokutil = (enabled: boolean): SectionOut => ok(`SecureBoot ${enabled ? 'enabled' : 'disabled'}\n`);
/** efivarfs SecureBoot variable: 4 attribute bytes + value byte, as printed by `od -An -t u1`. */
export const sbEfivar = (enabled: boolean): SectionOut => ok(`   6   0   0   0   ${enabled ? 1 : 0}\n`);
export const noEfivar = (): SectionOut =>
  fail(1, 'od: /sys/firmware/efi/efivars/SecureBoot-8be4df61-93ca-11d2-aa0d-00e098032b8c: No such file or directory');

export const tpm2 = (): SectionOut => ok('present\nmajor=2\ntpmrm\n');
export const tpmAbsent = (): SectionOut => ok('absent\n');

export const sysblock = (rows: [string, number | '', number | ''][]): SectionOut => ok(rows.map(([k, p, s]) => `${k} ${p} ${s}`).join('\n') + '\n');

export const mdstatNone = (): SectionOut => ok('Personalities : \nunused devices: <none>\n');

export interface PciRec {
  slot: string;
  cls: string;
  vendor: string;
  device: string;
  driver?: string;
}
export function lspci(recs: PciRec[]): SectionOut {
  return ok(
    recs
      .map(
        (r) =>
          `Slot:\t${r.slot}\nClass:\t${r.cls}\nVendor:\t${r.vendor}\nDevice:\t${r.device}\nSVendor:\t${r.vendor}\nSDevice:\t${r.device}\n` +
          (r.driver ? `Driver:\t${r.driver}\nModule:\t${r.driver}\n` : ''),
      )
      .join('\n'),
  );
}

export interface IpIf {
  ifindex: number;
  name: string;
  mac: string;
  oper: string;
  loopback?: boolean;
  addrs: { family: 'inet' | 'inet6'; local: string; prefixlen: number; scope: string; dynamic?: boolean }[];
  vlanId?: number;
  link?: string;
}
/** `ip -j -d addr show` (iproute2 ≥ 4.14). */
export function ipAddrJson(ifs: IpIf[]): SectionOut {
  return ok(
    JSON.stringify(
      ifs.map((i) => ({
        ifindex: i.ifindex,
        ifname: i.name,
        ...(i.link ? { link: i.link } : {}),
        flags: i.loopback ? ['LOOPBACK', 'UP', 'LOWER_UP'] : ['BROADCAST', 'MULTICAST', 'UP', 'LOWER_UP'],
        mtu: i.loopback ? 65536 : 1500,
        operstate: i.oper,
        link_type: i.loopback ? 'loopback' : 'ether',
        address: i.mac,
        ...(i.vlanId !== undefined ? { linkinfo: { info_kind: 'vlan', info_data: { protocol: '802.1Q', id: i.vlanId, flags: ['REORDER_HDR'] } } } : {}),
        addr_info: i.addrs.map((a) => ({
          family: a.family,
          local: a.local,
          prefixlen: a.prefixlen,
          scope: a.scope,
          ...(a.dynamic ? { dynamic: true } : {}),
          valid_life_time: a.dynamic ? 86000 : 4294967295,
        })),
      })),
    ) + '\n',
  );
}

export const routeJson = (routes: { dev: string; gateway: string; protocol?: string }[]): SectionOut =>
  ok(JSON.stringify(routes.map((r) => ({ dst: 'default', gateway: r.gateway, dev: r.dev, protocol: r.protocol ?? 'static', flags: [] }))) + '\n');
export const emptyJsonList = (): SectionOut => ok('[]\n');

/** /sys/class/net loop: name|speed|operstate|carrier|driver|device-basename */
export const netsys = (rows: string[]): SectionOut => ok(['lo|||1||', ...rows].join('\n') + '\n');

export const resolvConf = (servers: string[], search = 'corp.example.com'): SectionOut =>
  ok(`# Generated by NetworkManager\nsearch ${search}\n` + servers.map((s) => `nameserver ${s}`).join('\n') + '\n');

export const realmJoined = (domain: string): SectionOut =>
  ok(
    `${domain}\n  type: kerberos\n  realm-name: ${domain.toUpperCase()}\n  domain-name: ${domain}\n  configured: kerberos-member\n` +
      '  server-software: active-directory\n  client-software: sssd\n  login-formats: %U@' + domain + '\n  login-policy: allow-realm-logins\n',
  );
export const realmEmpty = (): SectionOut => ok('');
export const adtoolsNone = (): SectionOut => ok('');

export interface Svc {
  unit: string;
  load?: string;
  active: string;
  sub: string;
  description: string;
}
/** systemd ≥ 246: `systemctl list-units --output=json`. */
export const servicesJson = (svcs: Svc[]): SectionOut =>
  ok(JSON.stringify(svcs.map((s) => ({ unit: s.unit, load: s.load ?? 'loaded', active: s.active, sub: s.sub, description: s.description }))) + '\n');
/** systemd < 246: the json attempt fails and the plain fallback runs. */
export const servicesPlain = (svcs: Svc[]): SectionOut => ({
  rc: 0,
  stderr: "Unknown output 'json'.",
  stdout: svcs.map((s) => `${s.unit.padEnd(40)} ${(s.load ?? 'loaded').padEnd(9)} ${s.active.padEnd(8)} ${s.sub.padEnd(8)} ${s.description}`).join('\n') + '\n',
});
export const unitFiles = (rows: [string, string][]): SectionOut => ok(rows.map(([u, s]) => `${u.padEnd(40)} ${s.padEnd(10)} ${s === 'static' ? '-' : 'enabled'}`).join('\n') + '\n');

export const STANDARD_SERVICES: Svc[] = [
  { unit: 'sshd.service', active: 'active', sub: 'running', description: 'OpenSSH server daemon' },
  { unit: 'chronyd.service', active: 'active', sub: 'running', description: 'NTP client/server' },
  { unit: 'kdump.service', active: 'failed', sub: 'failed', description: 'Crash recovery kernel arming' },
  { unit: 'nfs-server.service', active: 'inactive', sub: 'dead', description: 'NFS server and services' },
  { unit: 'systemd-journald.service', active: 'active', sub: 'running', description: 'Journal Service' },
  { unit: 'auditd.service', load: 'not-found', active: 'inactive', sub: 'dead', description: 'auditd.service' },
];
export const STANDARD_UNIT_FILES: [string, string][] = [
  ['sshd.service', 'enabled'],
  ['chronyd.service', 'enabled'],
  ['kdump.service', 'enabled'],
  ['nfs-server.service', 'disabled'],
  ['systemd-journald.service', 'static'],
];

export const hvLoadedNone = (): SectionOut => ({ rc: 1, stdout: '' });
export const hvLoaded = (mods: string[]): SectionOut => ok(mods.map((m) => `${m} 32768 0 - Live 0x0000000000000000`).join('\n') + '\n');
/** modules.dep paths (and builtins) of the Hyper-V guest drivers for the running kernel. */
export const hvAvailable = (kernel: string, mods: string[], builtin: string[] = [], ext = '.ko.xz'): SectionOut =>
  ok(
    '@DEP\n' +
      mods.map((m) => `kernel/drivers/${m.startsWith('hv_') ? 'hv' : 'hid'}/${m}${ext}`).join('\n') +
      (mods.length ? '\n' : '') +
      '@BUILTIN\n' +
      builtin.map((m) => `kernel/drivers/hv/${m}.ko`).join('\n') +
      '\n',
  );
export const ALL_HV = ['hv_vmbus', 'hv_storvsc', 'hv_netvsc', 'hv_utils', 'hyperv_keyboard', 'hid_hyperv'];

/** lvm2 JSON reports (`--reportformat json --units b --nosuffix`). */
export const lvsJson = (lvs: [string, string, number][]): SectionOut =>
  ok(JSON.stringify({ report: [{ lv: lvs.map(([lv, vg, size]) => ({ lv_name: lv, vg_name: vg, lv_size: String(size) })) }] }) + '\n');
export const vgsJson = (vgs: [string, number, number][]): SectionOut =>
  ok(JSON.stringify({ report: [{ vg: vgs.map(([vg, size, free]) => ({ vg_name: vg, vg_size: String(size), vg_free: String(free) })) }] }) + '\n');
export const pvsJson = (pvs: [string, string][]): SectionOut =>
  ok(JSON.stringify({ report: [{ pv: pvs.map(([pv, vg]) => ({ pv_name: pv, vg_name: vg })) }] }) + '\n');

export const GiB = 1024 ** 3;
export const MiB = 1024 ** 2;
