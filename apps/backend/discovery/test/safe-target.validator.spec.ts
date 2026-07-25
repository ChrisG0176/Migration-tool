import { validate } from 'class-validator';
import { CreateScanDto } from '../src/discovery/dto/create-scan.dto';
import {
  isBlockedIp,
  extractHostAndProtocol,
} from '../src/discovery/validators/safe-target.validator';

function makeDto(target: string): CreateScanDto {
  const dto = new CreateScanDto();
  dto.projectId = 'proj-1';
  dto.method = 'snmp';
  dto.target = target;
  return dto;
}

describe('IsSafeDiscoveryTarget', () => {
  it.each([
    'localhost',
    '127.0.0.1',
    '127.0.0.53',
    '10.0.0.5',
    '172.16.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '224.0.0.1',
    '255.255.255.255',
    '::1',
    'http://localhost:8080',
    'http://169.254.169.254/latest/meta-data',
    'foo.localhost',
  ])('rejects blocked target "%s"', async (target) => {
    const errors = await validate(makeDto(target));
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0].constraints).toBeDefined();
  });

  it.each([
    'file:///etc/passwd',
    'ftp://example.com/file',
    'gopher://example.com',
    'unix:/var/run/docker.sock',
  ])('rejects disallowed protocol "%s"', async (target) => {
    const errors = await validate(makeDto(target));
    expect(errors.length).toBeGreaterThan(0);
  });

  it.each([
    'vcenter.example.com',
    '8.8.8.8',
    'https://vcenter.example.com',
    'ldap://dc01.corp.example.com',
    'ldaps://dc01.corp.example.com',
  ])('accepts a routable target "%s"', async (target) => {
    const errors = await validate(makeDto(target));
    expect(errors).toHaveLength(0);
  });

  it('rejects an empty target', async () => {
    const errors = await validate(makeDto(''));
    expect(errors.length).toBeGreaterThan(0);
  });
});

describe('extractHostAndProtocol', () => {
  it('parses bare hostnames without a protocol', () => {
    expect(extractHostAndProtocol('vcenter.example.com')).toEqual({
      host: 'vcenter.example.com',
      protocol: null,
    });
  });

  it('parses host:port without a scheme', () => {
    expect(extractHostAndProtocol('10.0.0.5:9090')).toEqual({
      host: '10.0.0.5',
      protocol: null,
    });
  });

  it('parses a URL and lowercases the protocol', () => {
    expect(extractHostAndProtocol('https://vcenter.example.com:443/sdk')).toEqual({
      host: 'vcenter.example.com',
      protocol: 'https:',
    });
  });
});

describe('isBlockedIp', () => {
  it('flags RFC1918 and loopback ranges', () => {
    expect(isBlockedIp('10.1.2.3')).toBe(true);
    expect(isBlockedIp('172.31.255.255')).toBe(true);
    expect(isBlockedIp('192.168.100.1')).toBe(true);
    expect(isBlockedIp('127.0.0.1')).toBe(true);
    expect(isBlockedIp('169.254.169.254')).toBe(true);
  });

  it('allows public IPv4 addresses', () => {
    expect(isBlockedIp('8.8.8.8')).toBe(false);
    expect(isBlockedIp('1.1.1.1')).toBe(false);
  });

  it('flags IPv6 loopback and link-local', () => {
    expect(isBlockedIp('::1')).toBe(true);
    expect(isBlockedIp('fe80::1')).toBe(true);
  });
});
