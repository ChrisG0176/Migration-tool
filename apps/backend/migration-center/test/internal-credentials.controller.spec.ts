// M0-04: internal resolve route. Uses a real InternalAuthService to HMAC-verify a fake
// request, so InternalAuthService.getCaller() returns the signed caller exactly as at runtime.
jest.mock('@pwt-ms/logger', () => ({ NfLoggerService: class NfLoggerService {} }));

import { randomBytes } from 'crypto';
import { InternalServerErrorException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { InternalAuthService } from '@pwt-ms/internal-auth';
import { CredentialVault } from '@pwt-ms/credential-vault';
import { InternalCredentialsController } from '../src/credentials/internal-credentials.controller';
import { CredentialsService } from '../src/credentials/credentials.service';
import { CredentialResolutionError } from '../src/credentials/credentials.types';
import { makeInMemoryCredentialRepo } from './helpers/in-memory-credential-repo';

const SECRET = 'S3cr3t-internal';
const user = { sub: 'user-1', realm_access: { roles: ['admin'] } };

async function verifiedRequest(auth: InternalAuthService, caller: string, path: string) {
  const headers = auth.signRequest('GET', path, '', caller) as unknown as Record<string, string>;
  const req = { method: 'GET', originalUrl: path, headers: { ...headers, 'x-request-id': 'corr-7' }, body: {} };
  expect(await auth.verifyIncomingRequest(req)).toBe(true);
  return req;
}

describe('InternalCredentialsController (M0-04)', () => {
  let auth: InternalAuthService;
  let audit: { record: jest.Mock };
  let service: CredentialsService;
  let controller: InternalCredentialsController;
  let id: string;

  beforeEach(async () => {
    auth = new InternalAuthService({ getOrThrow: () => 'x'.repeat(40), get: () => undefined } as never);
    audit = { record: jest.fn().mockResolvedValue(undefined) };
    const vault = CredentialVault.fromEnv({ PWT_MS_CREDENTIAL_MASTER_KEY: randomBytes(32).toString('base64') });
    service = new CredentialsService(makeInMemoryCredentialRepo() as never, vault, audit as never, []);
    controller = new InternalCredentialsController(service, audit as never);
    id = (await service.create({ name: 'hv', kind: 'winrm', username: 'admin', domain: 'CORP', secret: SECRET }, user)).id;
    audit.record.mockClear();
  });

  const path = (cid: string) => `/migration-center/internal/credentials/${cid}/secret?purpose=execution`;

  it('resolves {id, kind, username, domain, secret} and audits actor system:<caller>', async () => {
    const req = await verifiedRequest(auth, 'hyperv-migration', path(id));
    const res = await controller.resolve(id, req, 'execution');
    expect(res).toEqual({ id, kind: 'winrm', username: 'admin', domain: 'CORP', secret: SECRET });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({
      actor: { id: 'system:hyperv-migration' },
      action: 'credential.resolve',
      outcome: 'success',
      correlationId: 'corr-7',
      details: expect.objectContaining({ purpose: 'execution' }),
    }));
  });

  it('ignores a purpose that is not a safe label', async () => {
    const req = await verifiedRequest(auth, 'validation', path(id));
    await controller.resolve(id, req, 'x'.repeat(200));
    const details = audit.record.mock.calls[0][0].details as Record<string, unknown>;
    expect(details['purpose']).toBeUndefined();
  });

  it('forwards the trusted tenant scope to credential resolution', async () => {
    const scopedId = (await service.create({ name: 'tenant-hv', kind: 'winrm', username: 'admin', domain: 'CORP', secret: SECRET }, user, undefined, 'tenant-a')).id;
    const req = await verifiedRequest(auth, 'hyperv-migration', path(scopedId));
    const spy = jest.spyOn(service, 'resolveSecret');
    await controller.resolve(scopedId, req, 'hyperv-capability-probe', 'tenant-a');
    expect(spy).toHaveBeenCalledWith(scopedId, expect.objectContaining({ tenantId: 'tenant-a' }));
  });

  it('denies (401, audited "denied") a request that was not HMAC-verified', async () => {
    await expect(controller.resolve(id, { headers: {} }, undefined)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'credential.resolve', outcome: 'denied' }));
  });

  it('404 for an unknown credential (audited failure)', async () => {
    const other = '00000000-0000-4000-8000-000000000000';
    const req = await verifiedRequest(auth, 'hyperv-migration', path(other));
    await expect(controller.resolve(other, req, undefined)).rejects.toBeInstanceOf(NotFoundException);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'failure' }));
  });

  it('decrypt failure -> generic 500 without the vault error code', async () => {
    jest.spyOn(service, 'resolveSecret').mockRejectedValueOnce(new CredentialResolutionError());
    const req = await verifiedRequest(auth, 'hyperv-migration', path(id));
    const err = await controller.resolve(id, req, undefined).then(() => undefined, (e: unknown) => e);
    expect(err).toBeInstanceOf(InternalServerErrorException);
    const body = JSON.stringify((err as InternalServerErrorException).getResponse());
    expect(body).toContain('Credential could not be resolved');
    expect(body).not.toMatch(/DECRYPTION_FAILED|UNKNOWN_KEY_VERSION|MALFORMED/);
  });

  it('an unexpected error is also reported generically', async () => {
    jest.spyOn(service, 'resolveSecret').mockRejectedValueOnce(new Error(`driver error with ${SECRET}`));
    const req = await verifiedRequest(auth, 'hyperv-migration', path(id));
    const err = await controller.resolve(id, req, undefined).then(() => undefined, (e: unknown) => e);
    expect(err).toBeInstanceOf(InternalServerErrorException);
    expect(JSON.stringify((err as InternalServerErrorException).getResponse())).not.toContain(SECRET);
  });
});
