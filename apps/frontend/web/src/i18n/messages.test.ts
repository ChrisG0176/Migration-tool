import { describe, expect, it } from 'vitest';
import { createTranslator } from 'next-intl';
import en from './messages/en';
import de from './messages/de';
import fr from './messages/fr';
import { mergeMessages } from './merge';

function leaves(obj: Record<string, unknown>, prefix = ''): Map<string, string> {
  const out = new Map<string, string>();
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object') {
      for (const [kk, vv] of leaves(v as Record<string, unknown>, key)) out.set(kk, vv);
    } else {
      out.set(key, String(v));
    }
  }
  return out;
}

const locales = { en, de, fr } as const;
const enLeaves = leaves(en);

// Strings that are legitimately identical across languages (technical terms, codes).
const SAME_AS_EN_ALLOWED = new Set([
  'hyperv.common.httpStatus', 'hyperv.status.ok', 'hyperv.form.schemeHttp', 'hyperv.form.port',
  'hyperv.detail.port', 'hyperv.detail.fqdn', 'hyperv.detail.cluster', 'hyperv.detail.storageType',
  'hyperv.detail.switchType', 'hyperv.vms.vcpu', 'hyperv.vms.host', 'hyperv.vmDetail.host',
  'hyperv.vmDetail.vlan', 'hyperv.vmDetail.controller', 'hyperv.vmDetail.format', 'hyperv.vmDetail.vhdType',
  'hyperv.vmDetail.firmware', 'hyperv.vmDetail.switch', 'hyperv.vmDetail.nicName', 'hyperv.detail.storageName',
  'hyperv.detail.switchName', 'hyperv.detail.scheme', 'hyperv.hosts.actions', 'hyperv.hosts.details',
  'hyperv.hosts.vms', 'hyperv.hosts.role', 'hyperv.role.source', 'hyperv.run.status', 'hyperv.run.warnings',
  'hyperv.vms.generation', 'hyperv.vms.name', 'hyperv.vmDetail.generation', 'credentials.name',
  'credentials.form.name', 'credentials.kind', 'credentials.form.kind', 'credentials.actions',
  'credentials.kinds.winrm', 'hyperv.vms.title', 'hyperv.nav.vms', 'hyperv.detail.inventory',
  'hyperv.detail.storagePath', 'hyperv.vmDetail.general', 'hyperv.detail.ipAddress', 'hyperv.detail.osBuild',
  'hyperv.vms.gen1', 'hyperv.vms.gen2',
  // M2-06 physical servers: product names, protocols and cognates.
  'physical.bootMode.uefi',
  'physical.detail.controllerName', 'physical.detail.dhcp', 'physical.detail.distribution',
  'physical.detail.firmware', 'physical.detail.fqdn', 'physical.detail.gateways', 'physical.detail.hardware',
  'physical.detail.kernel', 'physical.detail.message', 'physical.detail.nicName', 'physical.detail.optional',
  'physical.detail.osBuild', 'physical.detail.osVersion', 'physical.detail.raidLevel',
  'physical.detail.remote', 'physical.detail.section', 'physical.detail.serviceName',
  'physical.detail.system', 'physical.detail.vlan', 'physical.detail.volume', 'physical.detail.volumes',
  'physical.encryption.bitlocker', 'physical.encryption.luks', 'physical.findings.kind.blocker',
  'physical.list.server', 'physical.osFamily.linux', 'physical.osFamily.windows',
  'physical.partitionStyle.gpt', 'physical.partitionStyle.mbr', 'physical.status.ok',
  'physical.volumeKind.partition',
]);

describe('app messages', () => {
  for (const [name, messages] of Object.entries(locales)) {
    const l = leaves(messages);

    it(`${name}: has exactly the en keys`, () => {
      expect([...l.keys()].sort()).toEqual([...enLeaves.keys()].sort());
    });

    it(`${name}: every message is valid ICU and formats`, () => {
      const errors: string[] = [];
      const t = createTranslator({
        locale: name,
        messages: messages as unknown as Record<string, string>,
        onError: (e) => errors.push(e.message),
      }) as unknown as (key: string, values?: Record<string, string | number>) => string;
      for (const key of l.keys()) {
        const out = t(key, {
          status: 409, id: 'x', count: 2, address: 'h', running: 1, total: 2, shown: 1,
          sockets: 2, cores: 8, logical: 32, free: '1 GB', name: 'n', project: 'p',
          port: 22, used: '1 GiB', number: 0,
        });
        expect(out, `${name}:${key}`).not.toContain('{');
      }
      expect(errors).toEqual([]);
    });

    if (name !== 'en') {
      it(`${name}: is translated, not an English copy`, () => {
        const copies = [...l].filter(([k, v]) => enLeaves.get(k) === v && !SAME_AS_EN_ALLOWED.has(k)).map(([k]) => k);
        expect(copies).toEqual([]);
      });
    }
  }

  it('mergeMessages adds app namespaces without dropping shared keys', () => {
    const merged = mergeMessages(
      { common: { save: 'Save' }, migrationCenter: { title: 'MC' } },
      { migrationCenter: { extra: 'E' }, hyperv: { nav: { hosts: 'H' } } },
    );
    expect(merged).toEqual({
      common: { save: 'Save' },
      migrationCenter: { title: 'MC', extra: 'E' },
      hyperv: { nav: { hosts: 'H' } },
    });
  });
});
