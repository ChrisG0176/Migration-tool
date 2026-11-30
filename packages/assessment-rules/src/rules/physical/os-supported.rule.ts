import type { AssessmentFindingV1, PhysicalOsV1 } from '@pwt-ms/types';
import type { PhysicalRule } from '../../rule';
import { compareVersion, finding, Inventory, parseVersion, RuleMeta } from './shared';

const META: RuleMeta = { id: 'physical.os.supported', version: 1 };

/*
 * Supported guest matrix, kept as data.
 * Sources (Microsoft Learn):
 *  - "Supported Windows guest operating systems for Hyper-V on Windows Server"
 *  - "Supported Linux and FreeBSD virtual machines for Hyper-V on Windows"
 * This is a support check only (can Hyper-V run this guest with integration services). Vendor
 * support lifecycle / end-of-life is an M3 concern and is not evaluated here.
 * Bump META.version whenever this matrix changes.
 */
export const WINDOWS_GUEST_SUPPORT = {
  /** Windows Server 2012 = NT 6.2; anything older (2008 R2 = 6.1) is unsupported. */
  minimumServerNtVersion: [6, 2],
  minimumServerYear: 2012,
  /** Client Windows: only Windows 10 and 11 (NT 10.0) are on the list. Windows 8/8.1 (6.2/6.3) are not. */
  minimumClientNtVersion: [10, 0],
  supportedClientReleases: ['10', '11'],
} as const;

/** Keyed by os-release ID (lower-case). Minimum VERSION_ID, numeric compare. */
export const LINUX_GUEST_SUPPORT: Readonly<Record<string, { label: string; minimumVersion: readonly number[] }>> = {
  rhel: { label: 'Red Hat Enterprise Linux', minimumVersion: [7] },
  centos: { label: 'CentOS', minimumVersion: [7] },
  rocky: { label: 'Rocky Linux', minimumVersion: [7] },
  almalinux: { label: 'AlmaLinux', minimumVersion: [7] },
  ol: { label: 'Oracle Linux', minimumVersion: [7] },
  ubuntu: { label: 'Ubuntu', minimumVersion: [18, 4] },
  debian: { label: 'Debian', minimumVersion: [10] },
  sles: { label: 'SUSE Linux Enterprise Server', minimumVersion: [12] },
  sles_sap: { label: 'SUSE Linux Enterprise Server for SAP', minimumVersion: [12] },
};

type Verdict =
  | { result: 'pass' }
  | { result: 'fail' | 'unknown'; reason: string; basis: Record<string, unknown> };

function evaluateWindows(os: PhysicalOsV1): Verdict {
  const nt = parseVersion(os.version);
  const isServer = os.name !== null && /server/i.test(os.name);
  if (nt && nt.length >= 2) {
    const ntVersion = `${nt[0]}.${nt[1]}`;
    if (compareVersion(nt.slice(0, 2), WINDOWS_GUEST_SUPPORT.minimumServerNtVersion) < 0) {
      return {
        result: 'fail',
        reason: `Windows NT ${ntVersion} is older than NT 6.2 (Windows Server 2012), the oldest Windows guest on the supported list.`,
        basis: { ntVersion, minimumServerNtVersion: '6.2' },
      };
    }
    if (compareVersion(nt.slice(0, 2), WINDOWS_GUEST_SUPPORT.minimumClientNtVersion) >= 0) return { result: 'pass' };
    // NT 6.2 / 6.3: Server 2012 / 2012 R2 are supported, client Windows 8 / 8.1 are not.
    if (os.name === null) {
      return {
        result: 'unknown',
        reason: `Windows NT ${ntVersion} is either Windows Server 2012/2012 R2 (supported) or Windows 8/8.1 (not supported), and the OS name is unknown.`,
        basis: { ntVersion },
      };
    }
    if (isServer) return { result: 'pass' };
    return {
      result: 'fail',
      reason: `Client Windows NT ${ntVersion} (Windows 8/8.1) is not on the supported list; only Windows 10 and 11 client guests are.`,
      basis: { ntVersion, supportedClientReleases: WINDOWS_GUEST_SUPPORT.supportedClientReleases },
    };
  }
  // No usable version: fall back to the product name.
  const name = os.name ?? '';
  const server = /Windows Server (\d{4})/i.exec(name);
  if (server) {
    const year = Number.parseInt(server[1], 10);
    if (year >= WINDOWS_GUEST_SUPPORT.minimumServerYear) return { result: 'pass' };
    return {
      result: 'fail',
      reason: `Windows Server ${year} is older than Windows Server 2012, the oldest Windows guest on the supported list.`,
      basis: { serverYearFromName: year, minimumServerYear: WINDOWS_GUEST_SUPPORT.minimumServerYear },
    };
  }
  const client = /Windows (XP|Vista|7|8\.1|8|10|11)\b/i.exec(name);
  if (client) {
    const release = client[1];
    if ((WINDOWS_GUEST_SUPPORT.supportedClientReleases as readonly string[]).includes(release)) return { result: 'pass' };
    return {
      result: 'fail',
      reason: `Windows ${release} is not on the supported list; only Windows 10 and 11 client guests are.`,
      basis: { clientReleaseFromName: release },
    };
  }
  return { result: 'unknown', reason: 'The Windows version and product name could not be read or recognised.', basis: {} };
}

function evaluateLinux(os: PhysicalOsV1): Verdict {
  const id = os.distributionId?.toLowerCase() ?? null;
  if (id === null) {
    return { result: 'unknown', reason: 'The Linux distribution (os-release ID) could not be read.', basis: {} };
  }
  const entry = LINUX_GUEST_SUPPORT[id];
  if (!entry) {
    return {
      result: 'unknown',
      reason: `Distribution "${id}" is not in the platform's supported-guest matrix; check Microsoft's Linux guest list manually.`,
      basis: { matrixIds: Object.keys(LINUX_GUEST_SUPPORT) },
    };
  }
  let version = parseVersion(os.version);
  let versionSource = 'version';
  if (version === null) {
    version = parseVersion(os.name);
    versionSource = 'name';
  }
  const minimum = entry.minimumVersion.join('.');
  if (version === null) {
    return {
      result: 'unknown',
      reason: `The ${entry.label} version could not be read.`,
      basis: { matrixEntry: entry.label, minimumVersion: minimum },
    };
  }
  if (compareVersion(version, entry.minimumVersion) >= 0) return { result: 'pass' };
  return {
    result: 'fail',
    reason: `${entry.label} ${version.join('.')} is older than ${entry.label} ${minimum}, the oldest supported release.`,
    basis: { matrixEntry: entry.label, minimumVersion: minimum, parsedVersion: version.join('.'), versionSource },
  };
}

/**
 * fail/blocker when the OS is older than the matrix minimum (or a client Windows other than 10/11);
 * unknown/warning when the facts are missing or the Linux distribution is not in the matrix;
 * no finding when supported.
 */
export const osSupportedRule: PhysicalRule = {
  ...META,
  appliesTo: 'physical',
  evaluate(inv: Inventory): AssessmentFindingV1[] {
    const os = inv.os;
    const verdict = os.family === 'windows' ? evaluateWindows(os) : os.family === 'linux' ? evaluateLinux(os) : null;
    const evidence = {
      family: os.family,
      name: os.name,
      version: os.version,
      build: os.build,
      distributionId: os.distributionId,
      kernelVersion: os.kernelVersion,
    };
    if (verdict === null) {
      return [
        finding(META, {
          result: 'unknown',
          severity: 'warning',
          title: 'Operating system family not recognised',
          explanation: 'The OS family is neither Windows nor Linux, so Hyper-V guest support could not be checked.',
          evidence,
          correctiveActions: ['Confirm the operating system manually against Microsoft\'s supported Hyper-V guest lists.'],
          ref: null,
        }),
      ];
    }
    if (verdict.result === 'pass') return [];
    if (verdict.result === 'fail') {
      return [
        finding(META, {
          result: 'fail',
          severity: 'blocker',
          title: `${os.name ?? 'This operating system'} is not a supported Hyper-V guest`,
          explanation:
            `${verdict.reason} Unsupported guests may lack working integration services (storage, network, heartbeat) on Hyper-V ` +
            'and are not supported by Microsoft after migration.',
          evidence: { ...evidence, ...verdict.basis },
          correctiveActions: [
            'Upgrade the operating system to a supported release before migration (a separate, operator-planned change), then re-run discovery.',
            'Alternatively, rebuild the workload on a new VM with a supported operating system and migrate the application and data.',
          ],
          ref: null,
        }),
      ];
    }
    return [
      finding(META, {
        result: 'unknown',
        severity: 'warning',
        title: 'Hyper-V guest support could not be confirmed',
        explanation: `${verdict.reason} Treated as unknown, not as supported.`,
        evidence: { ...evidence, ...verdict.basis },
        correctiveActions: [
          'Check the operating system and version against Microsoft\'s "Supported Windows guest operating systems for Hyper-V" or ' +
            '"Supported Linux and FreeBSD virtual machines for Hyper-V" pages, and record the result in the migration plan.',
          'If OS details are missing, re-run discovery and check its warnings.',
        ],
        ref: null,
      }),
    ];
  },
};
