export const REDACTED = '[REDACTED]';

/**
 * Key fragments that mark a value as secret. Keys are normalised to lower-case with
 * every non-alphanumeric character removed (`private_key`, `Private-Key` and `privateKey`
 * all become `privatekey`), then matched by substring.
 *
 * `credentialId` is deliberately NOT matched: ids are needed in the audit trail.
 */
export const DEFAULT_REDACTED_KEY_FRAGMENTS: readonly string[] = [
  'password',
  'passwd',
  'passphrase',
  'secret',
  'token',
  'privatekey',
  'apikey',
  'accesskey',
  'authorization',
  'cookie',
  'masterkey',
  'ciphertext',
  'encrypteddatakey',
];

const MAX_DEPTH = 8;

function normaliseKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function isSecretKey(key: string, fragments: readonly string[] = DEFAULT_REDACTED_KEY_FRAGMENTS): boolean {
  const k = normaliseKey(key);
  return fragments.some((f) => k.includes(f));
}

/**
 * Returns a deep copy of `value` with every property whose key looks secret replaced by
 * `[REDACTED]`. Handles arrays, nested objects, cycles, binary data and excessive depth.
 * The input is never mutated.
 */
export function redactSecrets<T>(value: T, extraFragments: readonly string[] = []): T {
  const fragments = extraFragments.length
    ? [...DEFAULT_REDACTED_KEY_FRAGMENTS, ...extraFragments.map(normaliseKey).filter(Boolean)]
    : DEFAULT_REDACTED_KEY_FRAGMENTS;
  const seen = new WeakSet<object>();

  const walk = (v: unknown, depth: number): unknown => {
    if (v === null || v === undefined) return v;
    if (typeof v === 'bigint') return v.toString();
    if (typeof v === 'function' || typeof v === 'symbol') return undefined;
    if (typeof v !== 'object') return v;
    if (v instanceof Date) return v.toISOString();
    if (Buffer.isBuffer(v) || ArrayBuffer.isView(v) || v instanceof ArrayBuffer) return '[Binary]';
    if (seen.has(v)) return '[Circular]';
    if (depth >= MAX_DEPTH) return '[MaxDepth]';
    seen.add(v);
    try {
      if (Array.isArray(v)) return v.map((item) => walk(item, depth + 1));
      if (v instanceof Error) return { name: v.name, message: v.message };
      if (v instanceof Map) {
        return walk(Object.fromEntries(Array.from(v.entries()).map(([k, val]) => [String(k), val])), depth);
      }
      const out: Record<string, unknown> = {};
      for (const [key, val] of Object.entries(v as Record<string, unknown>)) {
        if (isSecretKey(key, fragments)) {
          out[key] = REDACTED;
          continue;
        }
        const next = walk(val, depth + 1);
        if (next !== undefined) out[key] = next;
      }
      return out;
    } finally {
      seen.delete(v);
    }
  };

  return walk(value, 0) as T;
}
