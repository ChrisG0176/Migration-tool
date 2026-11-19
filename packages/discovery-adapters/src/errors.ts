import type { DiscoveryErrorType } from '@pwt-ms/types';

/**
 * Typed discovery errors. Every class carries `errorType` (the contract's `DiscoveryErrorType`),
 * which migration-center maps to the host's `connectionStatus` (IMPLEMENTATION_PLAN.md §4a).
 * Messages never contain credentials or full script text.
 */
export class DiscoveryConnectionError extends Error {
  readonly errorType: DiscoveryErrorType = 'connection';
  constructor(
    message: string,
    public readonly host: string = 'unknown',
    public readonly cause?: unknown,
  ) {
    super(message);
    this.name = 'DiscoveryConnectionError';
  }
}

export class DiscoveryAuthError extends Error {
  readonly errorType: DiscoveryErrorType = 'auth';
  constructor(
    message: string,
    public readonly host: string = 'unknown',
    public readonly cause?: unknown,
  ) {
    super(message);
    this.name = 'DiscoveryAuthError';
  }
}

export class DiscoveryTimeoutError extends Error {
  readonly errorType: DiscoveryErrorType = 'timeout';
  constructor(
    message: string,
    public readonly host: string = 'unknown',
    public readonly timeoutMs: number = 0,
  ) {
    super(message);
    this.name = 'DiscoveryTimeoutError';
  }
}

export class DiscoveryParseError extends Error {
  readonly errorType: DiscoveryErrorType = 'parse';
  constructor(
    message: string,
    public readonly rawData?: unknown,
  ) {
    super(message);
    this.name = 'DiscoveryParseError';
  }
}

/** A remote PowerShell script exited non-zero (or reported a script-level failure). */
export class DiscoveryRemoteScriptError extends Error {
  readonly errorType: DiscoveryErrorType = 'remote-script';
  constructor(
    message: string,
    public readonly host: string = 'unknown',
    public readonly exitCode: number | null = null,
    public readonly scriptId: string | null = null,
  ) {
    super(message);
    this.name = 'DiscoveryRemoteScriptError';
  }
}

/** The host answers WinRM but the Hyper-V role / PowerShell module is not available. */
export class DiscoveryHyperVRoleMissingError extends Error {
  readonly errorType: DiscoveryErrorType = 'hyperv-role-missing';
  constructor(
    message: string,
    public readonly host: string = 'unknown',
  ) {
    super(message);
    this.name = 'DiscoveryHyperVRoleMissingError';
  }
}

/** Returns the contract error type of any error ('unknown' when it is not a typed discovery error). */
export function discoveryErrorTypeOf(err: unknown): DiscoveryErrorType {
  const t = (err as { errorType?: unknown } | null)?.errorType;
  switch (t) {
    case 'auth':
    case 'timeout':
    case 'connection':
    case 'hyperv-role-missing':
    case 'remote-script':
    case 'parse':
      return t;
    default:
      return 'unknown';
  }
}
