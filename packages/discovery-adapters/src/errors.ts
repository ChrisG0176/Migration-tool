export class DiscoveryConnectionError extends Error {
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
  constructor(
    message: string,
    public readonly rawData?: unknown,
  ) {
    super(message);
    this.name = 'DiscoveryParseError';
  }
}
