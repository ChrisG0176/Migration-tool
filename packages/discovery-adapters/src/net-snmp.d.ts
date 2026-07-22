declare module 'net-snmp' {
  export interface Varbind {
    oid: string;
    value: Buffer | number | string | null;
    type: number;
  }
  export interface Session {
    get(oids: string[], callback: (err: Error | null, varbinds: Varbind[]) => void): void;
    getNext(oids: string[], callback: (err: Error | null, varbinds: Varbind[]) => void): void;
    close(): void;
  }
  export const Version1: number;
  export const Version2c: number;
  export const Version3: number;
  export function createSession(host: string, community: string, options?: Record<string, unknown>): Session;
  export function isVarbindError(varbind: Varbind): boolean;
  export const ObjectType: Record<string, number>;
  export const ErrorStatus: Record<string, number>;
}
