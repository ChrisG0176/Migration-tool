// ProWinTech Migration Suite — @pwt-ms/discovery-adapters — common adapter interface

export interface DiscoveryResult<T> {
  success: boolean;
  data?: T;
  error?: string;
  durationMs: number;
  discoveredAt: Date;
}

export interface AdapterHealth {
  reachable: boolean;
  latencyMs?: number;
  version?: string;
  error?: string;
}

export interface IDiscoveryAdapter<TCredentials, TInventory, TTopology> {
  discover(host: string, credentials: TCredentials): Promise<DiscoveryResult<TInventory>>;
  inventory(host: string, credentials: TCredentials): Promise<DiscoveryResult<TInventory>>;
  validate(host: string, credentials: TCredentials): Promise<DiscoveryResult<boolean>>;
  health(host: string, credentials: TCredentials): Promise<AdapterHealth>;
  topology(host: string, credentials: TCredentials): Promise<DiscoveryResult<TTopology>>;
  dependencies(host: string, credentials: TCredentials): Promise<DiscoveryResult<DependencyInfo[]>>;
}

export interface DependencyInfo {
  sourceHost: string;
  targetHost: string;
  dependencyType: string;
  protocol?: string;
  port?: number;
  description?: string;
}
