import { ForbiddenException } from '@nestjs/common';
import { resolveTenantId } from '../tenant';

describe('resolveTenantId', () => {
  it('prefers the explicit tenant claim', () => {
    expect(resolveTenantId({ sub: 'user-1', tenant_id: 'tenant-a', groups: ['/tenants/tenant-a'] })).toBe('tenant-a');
  });

  it('accepts the single supported tenant group convention', () => {
    expect(resolveTenantId({ sub: 'user-1', groups: ['/teams/ops', '/tenants/tenant-b'] })).toBe('tenant-b');
  });

  it('fails closed when the tenant context is missing or ambiguous', () => {
    expect(() => resolveTenantId({ sub: 'user-1' })).toThrow(ForbiddenException);
    expect(() => resolveTenantId({ sub: 'user-1', groups: ['/tenants/a', '/tenants/b'] })).toThrow(ForbiddenException);
  });

  it('rejects inconsistent claim and group context', () => {
    expect(() => resolveTenantId({ sub: 'user-1', tenant_id: 'tenant-a', groups: ['/tenants/tenant-b'] })).toThrow(
      'Authenticated tenant context is inconsistent',
    );
  });
});
