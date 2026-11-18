import { REDACTED, isSecretKey, redactSecrets } from '../redact';

describe('redactSecrets', () => {
  it('redacts secret-looking keys recursively in objects and arrays', () => {
    const input = {
      credentialId: 'cred-1',
      username: 'svc-migrate',
      password: 'hunter2',
      nested: {
        clientSecret: 's3cr3t',
        api_key: 'ak',
        'Private-Key': '-----BEGIN',
        sshPassphrase: 'pp',
        deeper: [{ accessToken: 'tok-value-1', refresh_token: 'rt-value-2', ok: 1 }],
      },
      headers: { Authorization: 'Bearer abc', Cookie: 'sid=1' },
      record: { ciphertext: 'pwtcv1....', encryptedDataKey: 'x', keyVersion: 'v1' },
    };
    const out = redactSecrets(input);
    expect(out).toEqual({
      credentialId: 'cred-1',
      username: 'svc-migrate',
      password: REDACTED,
      nested: {
        clientSecret: REDACTED,
        api_key: REDACTED,
        'Private-Key': REDACTED,
        sshPassphrase: REDACTED,
        deeper: [{ accessToken: REDACTED, refresh_token: REDACTED, ok: 1 }],
      },
      headers: { Authorization: REDACTED, Cookie: REDACTED },
      record: { ciphertext: REDACTED, encryptedDataKey: REDACTED, keyVersion: 'v1' },
    });
    const json = JSON.stringify(out);
    for (const s of ['hunter2', 's3cr3t', 'Bearer abc', 'tok-value-1', 'rt-value-2', '-----BEGIN', 'pp"']) {
      expect(json).not.toContain(s);
    }
  });

  it('redacts a secret key even when its value is an object', () => {
    expect(redactSecrets({ secret: { value: 'x' } })).toEqual({ secret: REDACTED });
  });

  it('does not mutate the input', () => {
    const input = { password: 'p', inner: { token: 't' } };
    redactSecrets(input);
    expect(input).toEqual({ password: 'p', inner: { token: 't' } });
  });

  it('handles cycles, shared refs, binary, dates, errors, maps, bigint, functions and depth', () => {
    const shared = { a: 1 };
    const cyclic: Record<string, unknown> = { name: 'c', shared, again: shared };
    cyclic['self'] = cyclic;
    let deep: Record<string, unknown> = { leaf: true };
    for (let i = 0; i < 12; i++) deep = { child: deep };
    const out = redactSecrets({
      cyclic,
      buf: Buffer.from('password'),
      u8: new Uint8Array([1]),
      when: new Date('2026-01-01T00:00:00.000Z'),
      err: new Error('boom'),
      map: new Map<string, unknown>([['token', 'x'], ['ok', 'y']]),
      big: BigInt(5),
      fn: () => 1,
      deep,
      nil: null,
    }) as Record<string, unknown>;
    expect((out['cyclic'] as Record<string, unknown>)['self']).toBe('[Circular]');
    expect((out['cyclic'] as Record<string, unknown>)['again']).toEqual({ a: 1 });
    expect(out['buf']).toBe('[Binary]');
    expect(out['u8']).toBe('[Binary]');
    expect(out['when']).toBe('2026-01-01T00:00:00.000Z');
    expect(out['err']).toEqual({ name: 'Error', message: 'boom' });
    expect(out['map']).toEqual({ token: REDACTED, ok: 'y' });
    expect(out['big']).toBe('5');
    expect('fn' in out).toBe(false);
    expect(out['nil']).toBeNull();
    expect(JSON.stringify(out['deep'])).toContain('[MaxDepth]');
  });

  it('supports extra key fragments', () => {
    expect(redactSecrets({ pin: '1234', other: 1 }, ['PIN'])).toEqual({ pin: REDACTED, other: 1 });
  });

  it('isSecretKey normalises separators and case but keeps ids', () => {
    expect(isSecretKey('PASS_WORD')).toBe(true);
    expect(isSecretKey('hostname')).toBe(false);
    expect(isSecretKey('db_password')).toBe(true);
    expect(isSecretKey('X-Auth-Token')).toBe(true);
    expect(isSecretKey('credentialId')).toBe(false);
    expect(isSecretKey('keyVersion')).toBe(false);
  });
});
