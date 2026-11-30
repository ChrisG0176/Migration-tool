/**
 * M2 self-tests: batched-script interpretation, fakePhysicalHost() for Linux and Windows,
 * fakeWinRmClientFactory and fakeTargetResolver. All output is SYNTHETIC.
 */
import { Client as Ssh2Client } from 'ssh2';
import { resolveAllowedTarget } from '../../src/target-policy';
import { DiscoveryConnectionError } from '../../src/errors';
import { WinRmClient } from '../../src/winrm/winrm-client';
import {
  fakePhysicalHost,
  FakeSshHost,
  fakeTargetResolver,
  fakeWinRmClientFactory,
  installFakeSshTransport,
  installFakeWsmanTransport,
  linuxBaselineFixtures,
  parseShellScript,
  ReadOnlyViolationError,
  UnsupportedShellError,
} from './index';

function sshExec(host: string, command: string) {
  return new Promise<{ stdout: string; stderr: string; code: number }>((resolve, reject) => {
    const conn = new Ssh2Client();
    conn.on('error', reject);
    conn.on('ready', () => {
      conn.exec(command, (err, stream) => {
        if (err) {
          conn.end();
          return reject(err);
        }
        let stdout = '';
        let stderr = '';
        stream.on('data', (d: Buffer) => (stdout += d.toString()));
        stream.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
        stream.on('close', (code: number) => {
          conn.end();
          resolve({ stdout, stderr, code });
        });
      });
    });
    conn.connect({ host, port: 22, username: 'svc-inventory', password: 'fake-only' });
  });
}

/** Splits `@@name@@` delimited output the way a batching adapter might. */
function sections(stdout: string): Record<string, string> {
  const out: Record<string, string> = {};
  let cur = '';
  for (const line of stdout.split('\n')) {
    const m = /^@@(.+)@@$/.exec(line);
    if (m) {
      cur = m[1];
      out[cur] = '';
    } else if (cur) out[cur] += line + '\n';
  }
  for (const k of Object.keys(out)) out[k] = out[k].replace(/\n+$/, '');
  return out;
}

describe('parseShellScript', () => {
  it('splits statements and connectors', () => {
    expect(parseShellScript("a; b && c || d\n# comment\ne 'x;y' \"p&&q\" 2>&1 | f")).toEqual([
      { text: 'a', op: 'start' },
      { text: 'b', op: ';' },
      { text: 'c', op: '&&' },
      { text: 'd', op: '||' },
      { text: `e 'x;y' "p&&q" 2>&1 | f`, op: ';' },
    ]);
    expect(parseShellScript('a &&\n  b')).toEqual([
      { text: 'a', op: 'start' },
      { text: 'b', op: '&&' },
    ]);
  });

  it.each([
    'echo $(id -u)',
    'echo `id -u`',
    'echo "$(cat /sys/x 2>/dev/null)"',
    'echo "${d##*/}"',
    'if [ -d /x ]; then echo a; else echo b; fi',
    'for d in a b; do if [ -e $d ]; then echo $d; fi; done',
    '(cd /; ls)',
    '{ lsblk; } 2>&1',
    'case x in a) echo a;; *) echo b;; esac',
    'm=/lib/modules/$(uname -r)',
  ])('keeps a compound / substitution statement whole and opaque: %s', (s) => {
    const st = parseShellScript(s);
    expect(st).toHaveLength(1);
    expect(st[0]).toMatchObject({ text: s, opaque: true });
  });

  it('a compound statement is one unit between its neighbours', () => {
    expect(parseShellScript('pb x; for d in a b; do echo $d; done; pe x $?').map((s) => [s.text, !!s.opaque])).toEqual([
      ['pb x', false],
      ['for d in a b; do echo $d; done', true],
      ['pe x $?', false],
    ]);
  });

  it('parses one-line function definitions', () => {
    const [st] = parseShellScript("pb(){ printf '@@B:%s@@\\n' \"$1\"; printf '@@B:%s@@\\n' \"$1\" >&2; }");
    expect(st.fn?.name).toBe('pb');
    expect(st.fn?.body.map((b) => b.text)).toEqual([`printf '@@B:%s@@\\n' "$1"`, `printf '@@B:%s@@\\n' "$1" >&2`]);
  });

  it.each(['cat <<EOF\nx\nEOF', 'sleep 1 &', 'if true; then echo x', 'echo )', 'echo "unterminated'])('rejects unsupported construct: %s', (s) =>
    expect(() => parseShellScript(s)).toThrow(UnsupportedShellError),
  );
});

describe("FakeSshHost shell: 'interpret' (batched scripts)", () => {
  afterEach(() => jest.restoreAllMocks());

  const BATCH = [
    'export LC_ALL=C',
    "echo '@@os@@'; cat /etc/os-release",
    'echo "@@kernel@@"; uname -r',
    'echo @@boot@@; test -d /sys/firmware/efi && echo uefi || echo bios',
    "echo '@@lsblk@@'; lsblk -J -b -o NAME,SIZE 2>/dev/null",
    'echo "@@dmi@@"; sudo -n dmidecode -t system 2>&1; echo "rc=$?"',
    'echo "@@virt@@"; systemd-detect-virt || true',
    'echo "@@mok@@"; mokutil --sb-state 2>&1',
    'echo "@@nets@@"; ls /sys/class/net',
    'echo "@@missing@@"; cat /etc/does-not-exist 2>&1; echo "rc=$?"',
  ].join('\n');

  it('answers each statement and reassembles stdout like bash', async () => {
    const host = fakePhysicalHost({
      os: 'linux',
      hostname: 'srv-lnx01',
      addresses: ['10.0.1.21'],
      sudo: 'password-required',
      ...linuxBaselineFixtures(),
      files: { ...linuxBaselineFixtures().files, '/sys/class/net/eth0/address': '00:15:5d:00:00:01\n', '/sys/class/net/lo/address': '00:00:00:00:00:00\n' },
      unmatched: 'not-found',
    }).fixture('lsblk', { json: { blockdevices: [{ name: 'sda', size: 107374182400 }] } });
    installFakeSshTransport([host]);

    const r = await sshExec('10.0.1.21', BATCH);
    const s = sections(r.stdout);
    expect(s.os).toContain('ID="rhel"');
    expect(s.kernel).toBe('5.14.0-427.13.1.el9_4.x86_64');
    expect(s.boot).toBe('uefi');
    expect(JSON.parse(s.lsblk)).toEqual({ blockdevices: [{ name: 'sda', size: 107374182400 }] });
    expect(s.dmi).toBe('sudo: a password is required\nrc=1'); // 2>&1 folds sudo's stderr into stdout
    expect(s.virt).toBe('none');
    expect(s.mok).toBe('SecureBoot enabled');
    expect(s.nets).toBe('eth0\nlo');
    expect(s.missing).toBe('cat: /etc/does-not-exist: No such file or directory\nrc=1');
    expect(r.code).toBe(0); // last statement: echo
    expect(host.executedCommands()).toEqual([BATCH]); // one exec
    expect(host.ranStatement('sudo -n dmidecode')).toBe(true);
    expect(host.statementLog.find((e) => e.statement.startsWith('sudo'))?.answeredBy).toBe('sudo-refused');
    expect(host.unmatchedStatements).toEqual([]);
  });

  it('`on()` rules apply per statement and win over fixtures; `times` is honoured', async () => {
    const host = fakePhysicalHost({ os: 'linux', hostname: 'lnx21', commands: { 'uname -s': 'Linux\n' } })
      .on(/^uname -s$/, { stdout: 'FreeBSD\n' }, 1);
    installFakeSshTransport([host]);
    await expect(sshExec('lnx21', 'echo a; uname -s')).resolves.toMatchObject({ stdout: 'a\nFreeBSD\n' });
    await expect(sshExec('lnx21', 'echo a; uname -s')).resolves.toMatchObject({ stdout: 'a\nLinux\n' });
  });

  it('longest prefix fixture wins; RegExp fixtures via the array form', async () => {
    const host = new FakeSshHost({
      hostname: 'lnx22',
      shell: 'interpret',
      commands: [
        ['uname', 'generic\n'],
        ['uname -r', 'kernel\n'],
        [/^ip -j (addr|a)\b/, { json: [{ ifname: 'eth0' }] }],
      ],
    });
    installFakeSshTransport([host]);
    expect((await sshExec('lnx22', 'uname -r; uname -m')).stdout).toBe('kernel\ngeneric\n');
    expect(JSON.parse((await sshExec('lnx22', 'ip -j addr show')).stdout)).toEqual([{ ifname: 'eth0' }]);
  });

  it('&&, ||, $?, variables, printf, exit and fd redirections', async () => {
    const host = new FakeSshHost({ hostname: 'lnx23', shell: 'interpret', commands: { 'lvs': { stderr: 'WARNING: x\n', exitCode: 5 } } });
    installFakeSshTransport([host]);
    const script = [
      'X=one; export Y=two',
      'echo "$X ${Y}"',
      "printf '%s=%d\\n' a 1 b 2",
      'lvs 2>/dev/null; echo "rc=$?"',
      'lvs >/dev/null 2>&1 || echo failed',
      'lvs 2>&1 >/dev/null',
      'false && echo never || echo recovered',
      'echo to-stderr >&2',
      "echo 'single $X'",
      'exit 3',
      'echo after-exit',
    ].join('\n');
    const r = await sshExec('lnx23', script);
    expect(r.stdout).toBe('one two\na=1\nb=2\nrc=5\nfailed\nWARNING: x\nrecovered\nsingle $X\n');
    expect(r.stderr).toBe('to-stderr\n');
    expect(r.code).toBe(3);
  });

  it.each([
    ['empty-ok', { stdout: '@@\n', stderr: '', code: 0 }],
    ['not-found', { stdout: '@@\n', stderr: 'bash: line 1: lspci: command not found\n', code: 127 }],
    ['error', { stdout: '@@\n', stderr: "FakeHost(lnx24): no scripted response for 'lspci'\n", code: 1 }],
  ] as const)("unmatched: '%s'", async (unmatched, expected) => {
    const host = new FakeSshHost({ hostname: 'lnx24', shell: 'interpret', unmatched });
    installFakeSshTransport([host]);
    await expect(sshExec('lnx24', 'echo @@; lspci -mm')).resolves.toEqual(expected);
    expect(host.unmatchedStatements).toEqual(['lspci -mm']);
  });

  it("unmatched: 'fail-test' throws and names the statement", async () => {
    const host = new FakeSshHost({ hostname: 'lnx25', shell: 'interpret', unmatched: 'fail-test' });
    installFakeSshTransport([host]);
    const conn = new Ssh2Client();
    await new Promise<void>((r) => conn.on('ready', () => r()).connect({ host: 'lnx25', username: 'u', password: 'p' }));
    expect(() => conn.exec('echo ok; lspci', () => undefined)).toThrow(/No scripted response on 'lnx25' for statement: lspci/);
    conn.end();
  });

  it('functions with positional parameters, stdout/stderr markers and $? of the previous command', async () => {
    const host = new FakeSshHost({ hostname: 'lnx30', shell: 'interpret', commands: { 'uname -s': 'Linux\n', lvs: { stderr: 'denied\n', exitCode: 5 } } });
    installFakeSshTransport([host]);
    const script = [
      "pb(){ printf '@@B:%s@@\\n' \"$1\"; printf '@@B:%s@@\\n' \"$1\" >&2; }",
      "pe(){ printf '@@E:%s:%s@@\\n' \"$1\" \"$2\"; }",
      'pb a; uname -s; pe a $?',
      'pb b; lvs; pe b $?',
    ].join('\n');
    const r = await sshExec('lnx30', script);
    expect(r.stdout).toBe('@@B:a@@\nLinux\n@@E:a:0@@\n@@B:b@@\n@@E:b:5@@\n');
    expect(r.stderr).toBe('@@B:a@@\n@@B:b@@\ndenied\n');
  });

  it('opaque statements are answered by a rule/fixture on their text, else by the unmatched policy', async () => {
    const host = new FakeSshHost({ hostname: 'lnx31', shell: 'interpret', unmatched: 'empty-ok', commands: [[/^for f in sys_vendor/, 'sys_vendor=Fabrikam\n']] });
    installFakeSshTransport([host]);
    const r = await sshExec('lnx31', "echo a; for f in sys_vendor product_name; do printf '%s=%s\\n' \"$f\" \"$(cat /x/$f)\"; done; echo b; if [ -d /y ]; then echo y; fi; echo c");
    expect(r.stdout).toBe('a\nsys_vendor=Fabrikam\nb\nc\n');
    expect(host.unmatchedStatements).toEqual(['if [ -d /y ]; then echo y; fi']);
  });

  it('scripts the interpreter cannot model fall back to whole-exec rules, then the unmatched policy', async () => {
    const host = new FakeSshHost({ hostname: 'lnx26', shell: 'interpret', unmatched: 'empty-ok' }).on(/^cat <<EOF/, { stdout: 'heredoc\n' });
    installFakeSshTransport([host]);
    await expect(sshExec('lnx26', 'cat <<EOF\nx\nEOF')).resolves.toMatchObject({ stdout: 'heredoc\n' });
    await expect(sshExec('lnx26', 'sleep 1 &')).resolves.toEqual({ stdout: '', stderr: '', code: 0 });
  });

  it('a fixture can fail the transport mid-batch', async () => {
    const host = new FakeSshHost({ hostname: 'lnx27', shell: 'interpret', commands: { lsblk: { fail: 'timeout' } } });
    installFakeSshTransport([host]);
    await expect(sshExec('lnx27', 'echo a; lsblk -J')).rejects.toThrow(/Timed out/);
  });

  it('the read-only guard still sees the whole batch first', async () => {
    const host = fakePhysicalHost({ os: 'linux', hostname: 'lnx28', ...linuxBaselineFixtures() });
    installFakeSshTransport([host]);
    await expect(sshExec('lnx28', 'echo @@a@@; uname -s; echo @@b@@; reboot')).rejects.toBeInstanceOf(ReadOnlyViolationError);
    expect(host.statementLog).toEqual([]);
    expect(host.takeViolations()).toHaveLength(1);
  });

  it('whole mode (default) also falls back to fixtures for a single-command exec', async () => {
    const host = new FakeSshHost({ hostname: 'lnx29', commands: { 'uname -s': 'Linux\n' } });
    installFakeSshTransport([host]);
    await expect(sshExec('lnx29', 'uname -s')).resolves.toMatchObject({ stdout: 'Linux\n' });
  });
});

describe('fakePhysicalHost()', () => {
  afterEach(() => jest.restoreAllMocks());

  it('linux defaults: source/read-only, interpret mode, sudo password-required, unmatched empty-ok', async () => {
    const host = fakePhysicalHost({ os: 'linux', hostname: 'srv-lnx02', addresses: ['10.0.1.22'] });
    expect(host.role).toBe('source');
    expect(host.readOnly).toBe(true);
    expect(host.sudoMode).toBe('password-required');
    installFakeSshTransport([host]);
    await expect(sshExec('10.0.1.22', 'echo x; lscpu -J; sudo -n lvs')).resolves.toEqual({ stdout: 'x\n', stderr: 'sudo: a password is required\n', code: 1 });
  });

  it('windows: answers -EncodedCommand scripts through the REAL WinRmClient (WS-Man fake)', async () => {
    const win = fakePhysicalHost({
      os: 'windows',
      hostname: 'srv-win01',
      addresses: ['10.0.1.31'],
      scripts: { 'Win32_OperatingSystem': { json: { caption: 'Microsoft Windows Server 2022 Standard', version: '10.0.20348' } } },
    });
    const transport = installFakeWsmanTransport([win]);
    const client = new WinRmClient({ host: '10.0.1.31', scheme: 'http', username: 'svc', password: 'fake-only', auth: 'basic', retries: 0, retryDelayMs: 0 });
    const r = await client.executePowerShell("$os = Get-CimInstance Win32_OperatingSystem\n[pscustomobject]@{ caption = $os.Caption } | ConvertTo-Json");
    expect(JSON.parse(r.stdout)).toEqual({ caption: 'Microsoft Windows Server 2022 Standard', version: '10.0.20348' });
    // Unscripted read-only scripts succeed empty (unmatched: 'empty-ok').
    await expect(client.executePowerShell('Get-Tpm | ConvertTo-Json')).resolves.toMatchObject({ stdout: '', exitCode: 0 });
    expect(win.executedCommands()[0]).toContain('Get-CimInstance Win32_OperatingSystem'); // decoded, not base64
    expect(transport.requests.length).toBeGreaterThan(0);
  });

  it('windows: writes are blocked even inside -EncodedCommand', async () => {
    const win = fakePhysicalHost({ os: 'windows', hostname: 'srv-win02', addresses: ['10.0.1.32'] });
    const { factory } = fakeWinRmClientFactory([win]);
    const client = factory({ hostAddress: '10.0.1.32', username: 'svc', password: 'fake-only' });
    const enc = Buffer.from('Suspend-BitLocker -MountPoint C:', 'utf16le').toString('base64');
    await expect(client.executePowerShell(`powershell.exe -NoProfile -EncodedCommand ${enc}`)).rejects.toBeInstanceOf(ReadOnlyViolationError);
    expect(win.takeViolations()[0].violations).toEqual(["destructive cmdlet 'Suspend-BitLocker'"]);
  });

  it('fakeWinRmClientFactory routes by address, records clients and refuses unknown hosts', async () => {
    const win = fakePhysicalHost({ os: 'windows', hostname: 'srv-win03', addresses: ['10.0.1.33'], credentials: { username: 'svc', password: 'fake-only' }, scripts: { hostname: 'SRV-WIN03\n' } });
    const f = fakeWinRmClientFactory([win]);
    await expect(f.factory({ hostAddress: 'srv-win03', username: 'LAB\\svc', password: 'fake-only' }).executePowerShell('hostname')).resolves.toMatchObject({ stdout: 'SRV-WIN03\n' });
    await expect(f.factory({ hostAddress: '10.0.1.33', username: 'svc', password: 'wrong' }).executePowerShell('hostname')).rejects.toThrow(/authentication failed/);
    await expect(f.factory({ hostAddress: '10.9.9.9', username: 'svc', password: 'x' }).executePowerShell('hostname')).rejects.toThrow(/ECONNREFUSED/);
    expect(f.unknownAddresses).toEqual(['10.9.9.9']);
    expect(f.clients).toHaveLength(3);
    expect(win.authAttempts).toBe(2);
  });
});

describe('fakeTargetResolver', () => {
  it('resolves fake host names to their IPs for resolveAllowedTarget() (no real DNS)', async () => {
    const lnx = fakePhysicalHost({ os: 'linux', hostname: 'srv-lnx01.lab.test', addresses: ['10.0.1.21'] });
    const resolver = fakeTargetResolver([lnx], { 'evil.lab.test': ['169.254.169.254'] });
    await expect(resolveAllowedTarget('srv-lnx01.lab.test', { resolver })).resolves.toEqual({ address: 'srv-lnx01.lab.test', resolvedIps: ['10.0.1.21'] });
    await expect(resolveAllowedTarget('evil.lab.test', { resolver })).rejects.toBeInstanceOf(DiscoveryConnectionError);
    await expect(resolveAllowedTarget('unknown.lab.test', { resolver })).rejects.toThrow(/Name resolution failed/);
  });
});
