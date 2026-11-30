/**
 * LinuxInventoryAdapter is read-only on the source (ADR-009) and elevates only allow-listed commands.
 * Every command string the adapter sends is checked by the adapter's own allow-list AND by QA's
 * independent classifier (test/fakes/command-guard.ts), plus an explicit deny-list below.
 */
import {
  LINUX_PROBE_SECTIONS, LINUX_SUDO_ALLOWED_COMMANDS, LINUX_SYSTEM_SECTIONS, assertReadOnlyShellCommand, buildLinuxBatch,
  isPrivilegedSectionId, parseLinuxBatchOutput,
} from '../../../src/adapters/linux-inventory.adapter';
import { classifyShell } from '../../fakes/command-guard';
import { ALL_LINUX_FIXTURES } from './fixtures/hosts';
import { TEST_PASSWORD, makeAdapter } from './helpers/run';

/** Things a discovery command must never contain (in command position or as redirection). */
const FORBIDDEN: RegExp[] = [
  /(^|[;&|(\s])(rm|rmdir|unlink|shred|wipefs|dd|truncate|tee|mv|cp|ln|chmod|chown|touch|mkdir|install)\s/,
  /\bmkfs(\.\w+)?\b|\bmke2fs\b|\bmkswap\b/,
  /\b(shutdown|reboot|poweroff|halt|telinit)\b/,
  /\bsystemctl\s+(start|stop|restart|reload|enable|disable|mask|unmask|kill|isolate|daemon-reload|set-\w+|edit|poweroff|reboot)\b/,
  /(^|[;&|\s])(u?mount)\s/,
  /\b(modprobe|insmod|rmmod|depmod)\b/,
  /\b(lv|vg|pv)(create|remove|change|extend|reduce|resize|rename)\b/,
  /\bmdadm\s+--(create|stop|remove|fail|grow|add|zero-superblock|assemble)\b/,
  /\bcryptsetup\s+(?!status\b)\w/,
  /\b(apt|apt-get|yum|dnf|zypper|rpm|dpkg|snap|pip)\b/,
  /\b(eval|exec)\s/,
  /\b(bash|sh|zsh|python\d?|perl)\s+-c\b/,
  /\bsudo\s+(?!-n\s)/,
];

function redirectTargets(cmd: string): string[] {
  const masked = cmd.replace(/'[^']*'/g, "''");
  return [...masked.matchAll(/>{1,2}\s*([^\s;|)]+)/g)].map((m) => m[1]).filter((t) => t !== '/dev/null' && !/^&\d$/.test(t));
}

describe('LinuxInventoryAdapter read-only guarantees', () => {
  for (const [name, fixture] of Object.entries(ALL_LINUX_FIXTURES)) {
    for (const useSudo of [true, false]) {
      it(`${name} (useSudo=${useSudo}): every command is read-only; sudo -n only on allow-listed commands`, async () => {
        const { adapter, host } = makeAdapter(fixture, { useSudo });
        await adapter.discover();
        const tc = makeAdapter(fixture, { useSudo });
        await tc.adapter.testConnection();
        expect(host.execCommands.length).toBeGreaterThanOrEqual(3);
        expect([...host.readOnlyViolations, ...tc.host.readOnlyViolations]).toEqual([]);
        for (const batch of [...host.execCommands, ...tc.host.execCommands]) {
          expect(() => assertReadOnlyShellCommand(batch)).not.toThrow();
          expect(classifyShell(batch)).toEqual({ readOnly: true, violations: [] });
          for (const re of FORBIDDEN) expect(batch).not.toMatch(re);
          expect(redirectTargets(batch)).toEqual([]);
          expect(batch).toContain('LC_ALL=C; export LC_ALL');
          expect(batch).not.toContain(TEST_PASSWORD);
        }
        for (const s of [...host.sections, ...tc.host.sections]) {
          if (s.cmd.includes('sudo')) {
            expect(useSudo).toBe(true);
            expect(fixture.uid).not.toBe(0); // root never needs sudo
            expect(s.cmd).toMatch(/^sudo -n \S/);
            expect(LINUX_SUDO_ALLOWED_COMMANDS as readonly string[]).toContain(s.cmd.split(' ')[2]);
            expect(isPrivilegedSectionId(s.id) || s.id === 'sudo_check').toBe(true);
          } else {
            const shouldBeSudo = useSudo && fixture.uid !== 0 && isPrivilegedSectionId(s.id);
            expect(shouldBeSudo).toBe(false);
          }
        }
      });
    }
  }

  it('static batches pass both checkers', () => {
    for (const sections of [LINUX_PROBE_SECTIONS, LINUX_SYSTEM_SECTIONS]) {
      const batch = buildLinuxBatch(sections);
      expect(classifyShell(batch).violations).toEqual([]);
    }
  });

  it.each([
    'rm -rf /',
    'dd if=/dev/zero of=/dev/sda',
    'mkfs.ext4 /dev/sdb1',
    'echo x > /etc/passwd',
    'cat /etc/hosts >> /tmp/x',
    'cat a | tee /etc/x',
    'systemctl stop sshd',
    'systemctl restart sshd',
    'systemctl enable --now foo',
    'shutdown -h now',
    'reboot',
    'mount /dev/sdb1 /mnt',
    'umount /',
    'modprobe hv_vmbus',
    'sudo lvs',
    'sudo -S lvs',
    'sudo -n rm -rf /',
    'sudo -n mdadm --stop /dev/md0',
    'sudo -n sudo -n lvs',
    'mdadm --create /dev/md9 --level=1',
    'ip addr add 1.2.3.4/24 dev eth0',
    'ip link set eth0 down',
    'hostname newname',
    'date -s 2020-01-01',
    'lvs; $(rm -rf /)',
    'cat `rm x`',
    'cryptsetup luksFormat /dev/sda',
    'dmidecode --dump-bin /tmp/x',
    'mokutil --import key.der',
    'bash -c "ls"',
    'eval ls',
    'realm join corp.example.com',
    'lvcreate -L 1G -n x vg',
    'cat <<EOF',
  ])('assertReadOnlyShellCommand refuses: %s', (cmd) => {
    expect(() => assertReadOnlyShellCommand(cmd)).toThrow(/not read-only/);
  });

  it('parses sections, keeps per-section stderr and marks interrupted sections (rc null)', () => {
    const out = parseLinuxBatchOutput(
      '@@PWT:B:a@@\nhello\n\n@@PWT:E:a:0@@\n@@PWT:B:b@@\npartial',
      '@@PWT:B:a@@\n\n@@PWT:E:a@@\n@@PWT:B:b@@\nboom\n',
    );
    expect(out.get('a')).toEqual({ id: 'a', stdout: 'hello', stderr: '', rc: 0 });
    expect(out.get('b')).toEqual({ id: 'b', stdout: 'partial', stderr: 'boom\n', rc: null });
  });
});
