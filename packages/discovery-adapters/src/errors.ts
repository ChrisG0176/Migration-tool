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

/** M2: the SSH server presented a host key that differs from the pinned fingerprint. */
export class DiscoveryHostKeyMismatchError extends Error {
  readonly errorType: DiscoveryErrorType = 'host-key-mismatch';
  constructor(
    message: string,
    public readonly host: string = 'unknown',
    /** Observed fingerprint ('SHA256:<base64>'); safe to show, it is public. */
    public readonly observedFingerprint: string | null = null,
  ) {
    super(message);
    this.name = 'DiscoveryHostKeyMismatchError';
  }
}

/** M2: the server answered but runs an OS other than the registered family, or one too old to inventory. */
export class DiscoveryUnsupportedOsError extends Error {
  readonly errorType: DiscoveryErrorType = 'unsupported-os';
  constructor(
    message: string,
    public readonly host: string = 'unknown',
  ) {
    super(message);
    this.name = 'DiscoveryUnsupportedOsError';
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
    case 'host-key-mismatch':
    case 'unsupported-os':
      return t;
    default:
      return 'unknown';
  }
}
