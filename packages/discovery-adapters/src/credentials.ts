export interface SnmpCredentials {
  community: string;
  version: '1' | '2c' | '3';
  port?: number;
  timeout?: number;
  authProtocol?: 'none' | 'md5' | 'sha';
  authKey?: string;
  privProtocol?: 'none' | 'des' | 'aes';
  privKey?: string;
  user?: string;
}

export interface SshCredentials {
  username: string;
  password?: string;
  privateKey?: string;
  passphrase?: string;
  port?: number;
  timeout?: number;
}

export interface WmiCredentials {
  username: string;
  password: string;
  domain?: string;
}

export interface LdapCredentials {
  url: string;
  bindDn: string;
  bindPassword: string;
  searchBase: string;
  tlsEnabled?: boolean;
  timeout?: number;
}

export interface VcenterCredentials {
  host: string;
  username: string;
  password: string;
  ignoreSslErrors?: boolean;
  port?: number;
  timeout?: number;
}

export interface AzureCredentials {
  tenantId: string;
  clientId: string;
  clientSecret: string;
  subscriptionId: string;
}

export interface AwsCredentials {
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  sessionToken?: string;
}

export interface HyperVCredentials {
  username: string;
  password: string;
  domain?: string;
  winrmPort?: number;
  winrmScheme?: 'http' | 'https';
  verifyCert?: boolean;
  timeout?: number;
}

export interface GcpCredentials {
  projectId: string;
  clientEmail: string;
  privateKey: string;
  region?: string;
}

export interface WinRmCredentials {
  username: string;
  password: string;
  domain?: string;
  port?: number;
  scheme?: 'http' | 'https';
  ignoreSslErrors?: boolean;
}
