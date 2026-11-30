/**
 * Read-only command classifier used by the fake hosts (ADR-009 §1, §5, §6).
 *
 * A host in `source` role must only ever see read-only commands. The classifiers below are
 * conservative: when in doubt they report a violation, because a false positive costs a
 * test author one `extraReadOnly` entry while a false negative could hide a destructive
 * command against a customer's source machine.
 *
 * These are test-harness checks, not a production sandbox. The production allow-list lives in
 * the migration engine's safe script runner (M4); these classifiers make sure tests catch
 * code that would send a write command to a source host.
 */

export interface CommandClassification {
  readOnly: boolean;
  /** Human-readable reasons, one per offending command/token. Empty when readOnly. */
  violations: string[];
}

// ---------------------------------------------------------------------------------------------
// PowerShell
// ---------------------------------------------------------------------------------------------

/** Verbs whose cmdlets are read-only (task contract: Get/Compare/Test/ConvertTo/Select/Where/ForEach/Measure). */
const PS_READ_ONLY_VERBS = new Set([
  'get', 'compare', 'test', 'convertto', 'convertfrom', 'select', 'where', 'foreach', 'measure', 'sort', 'group',
]);

/** Individual cmdlets outside the read-only verbs that do not change state. */
const PS_READ_ONLY_CMDLETS = new Set([
  'write-output', 'write-host', 'write-verbose', 'write-warning', 'write-error', 'write-debug', 'write-information',
  'write-progress', 'out-string', 'out-null', 'join-path', 'split-path', 'resolve-path', 'confirm-securebootuefi',
]);

/** Verbs that are explicitly destructive or configuration-changing. Reported with a clearer reason. */
const PS_DESTRUCTIVE_VERBS = new Set([
  'remove', 'stop', 'restart', 'set', 'new', 'move', 'export', 'import', 'format', 'clear',
  'suspend', 'checkpoint', 'rename', 'disable', 'enable', 'dismount', 'mount', 'uninstall', 'install',
  'initialize', 'resize', 'reset', 'restore', 'invoke', 'start', 'add', 'update', 'copy', 'out',
]);

/**
 * Approved PowerShell verbs (Get-Verb). Only Verb-Noun tokens whose verb is in this list are treated
 * as cmdlet invocations, so strings like 'en-US' or 'x-ms-header' are not false positives.
 */
const PS_APPROVED_VERBS = new Set([
  'add', 'approve', 'assert', 'backup', 'block', 'build', 'checkpoint', 'clear', 'close', 'compare', 'complete',
  'compress', 'confirm', 'connect', 'convert', 'convertfrom', 'convertto', 'copy', 'debug', 'deny', 'deploy',
  'disable', 'disconnect', 'dismount', 'edit', 'enable', 'enter', 'exit', 'expand', 'export', 'find', 'format',
  'get', 'grant', 'group', 'hide', 'import', 'initialize', 'install', 'invoke', 'join', 'limit', 'lock', 'measure',
  'merge', 'mount', 'move', 'new', 'open', 'optimize', 'out', 'ping', 'pop', 'protect', 'publish', 'push', 'read',
  'receive', 'redo', 'register', 'remove', 'rename', 'repair', 'request', 'reset', 'resize', 'resolve', 'restart',
  'restore', 'resume', 'revoke', 'save', 'search', 'select', 'send', 'set', 'show', 'skip', 'split', 'start',
  'step', 'stop', 'submit', 'suspend', 'switch', 'sync', 'tee', 'test', 'trace', 'unblock', 'undo', 'uninstall',
  'unlock', 'unprotect', 'unpublish', 'unregister', 'update', 'use', 'wait', 'watch', 'where', 'foreach', 'sort',
  'write',
]);

/** Aliases and native executables that change state, matched in command position. */
const PS_DANGEROUS_COMMANDS = [
  'rm', 'del', 'erase', 'rd', 'rmdir', 'ri', 'rni', 'ren', 'mv', 'move', 'mi', 'cp', 'copy', 'cpi', 'kill',
  'spps', 'sasv', 'spsv', 'iex', 'icm', 'shutdown', 'shutdown.exe', 'format', 'format.com', 'diskpart',
  'bcdedit', 'vssadmin', 'cipher', 'takeown', 'icacls', 'mountvol', 'manage-bde', 'wbadmin', 'sc', 'sc.exe',
  'net', 'netsh', 'reg', 'wmic', 'schtasks', 'sfc', 'dism', 'chkdsk', 'defrag', 'bootrec', 'sp', 'si', 'ni',
  'clc', 'cli', 'clp', 'clv', 'epcsv', 'ipcsv', 'ipmo', 'sv', 'set', 'tee',
];

/** .NET static/instance calls that write or terminate. */
const PS_DANGEROUS_DOTNET = [
  /::\s*(Delete|Move|Copy|Replace|Encrypt|Decrypt|SetAttributes|SetLastWriteTime|Create\w*|Write\w*|Append\w*|Open(Write)?|Kill|Exit|FailFast|Shutdown|Restart)\s*\(/i,
  /\.(Delete|Kill|Stop|Shutdown|Reboot|Terminate|Dismount|Format|RequestStateChange|DestroySystem|SetPowerState|InvokeMethod)\s*\(/i,
  /\bInvoke-(Expression|Command|WmiMethod|CimMethod|Item|RestMethod|WebRequest)\b/i,
];

function stripPsComments(script: string): string {
  return script.replace(/<#[\s\S]*?#>/g, ' ').replace(/(^|\s)#[^\n]*/g, '$1');
}

/** Removes the contents of single-quoted strings (never expanded by PowerShell). */
function stripSingleQuoted(script: string): string {
  return script.replace(/'(?:[^']|'')*'/g, "''");
}

// ---------------------------------------------------------------------------------------------
// powershell.exe -EncodedCommand (M1-01: the real WinRmClient sends every script this way)
// ---------------------------------------------------------------------------------------------

/**
 * Every unambiguous prefix of `-EncodedCommand` that powershell.exe / pwsh accept, plus the
 * documented short forms `-e` and `-ec`. Matched case-insensitively, with `-` or `/`.
 */
const ENCODED_PARAM = '(?:e|ec|en|enc|enco|encod|encode|encoded|encodedc|encodedco|encodedcom|encodedcomm|encodedcomma|encodedcomman|encodedcommand)';
const PS_EXE = String.raw`(?:powershell|pwsh)(?:\.exe)?`;

/**
 * Strictly decodes an -EncodedCommand payload (base64 of UTF-16LE). Returns undefined when the
 * payload is not canonical base64 of an even number of bytes, so callers can fail closed.
 */
export function decodeEncodedCommand(payload: string): string | undefined {
  const b64 = payload.trim();
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64) || b64.length % 4 !== 0) return undefined;
  const bytes = Buffer.from(b64, 'base64');
  if (bytes.length === 0 || bytes.length % 2 !== 0 || bytes.toString('base64') !== b64) return undefined;
  return bytes.toString('utf16le');
}

/**
 * If `text` is a powershell.exe command line (or just its arguments) whose script is passed as
 * `-EncodedCommand <base64>`, returns the decoded script; otherwise undefined. Accepts e.g.
 *   powershell.exe -NoProfile -NonInteractive -EncodedCommand <b64>
 *   -NoProfile -NonInteractive -EncodedCommand <b64>          (WS-Man <rsp:Arguments>)
 *   "C:\...\pwsh.exe" -enc <b64>
 */
export function decodePowerShellCommandLine(text: string): string | undefined {
  const tokens = text.trim().split(/\s+/);
  if (tokens.length < 2) return undefined;
  if (new RegExp(String.raw`^"?(?:.*[\\/])?${PS_EXE}"?$`, 'i').test(tokens[0])) tokens.shift();
  if (!tokens[0] || !/^[-/]/.test(tokens[0])) return undefined;
  const paramRe = new RegExp(`^[-/]${ENCODED_PARAM}$`, 'i');
  const idx = tokens.findIndex((t) => paramRe.test(t));
  // The payload must be the last token: anything after it would be ignored or rejected by powershell.exe.
  if (idx < 0 || idx !== tokens.length - 2) return undefined;
  return decodeEncodedCommand(tokens[idx + 1]);
}

/**
 * Finds `-EncodedCommand <payload>` invocations embedded in a script or shell command line
 * (`powershell -enc ...`, `pwsh.exe -NoProfile -EncodedCommand ...`, or a bare argument list at
 * the start of the text) and returns each payload, decoded or `undefined` when undecodable.
 */
function embeddedEncodedCommands(text: string): Array<{ payload: string; script: string | undefined }> {
  const re = new RegExp(
    // (a) a bare argument list at the start of the text, or (b) an invocation of powershell/pwsh anywhere.
    String.raw`(?:^\s*(?:[-/]\S+\s+(?:[^-/\s]\S*\s+)?)*?|\b${PS_EXE}["']?\s+(?:[^\n;|&]*?\s)?)` +
      String.raw`[-/]${ENCODED_PARAM}\s+["']?([^\s"';|&)]+)`,
    'gi',
  );
  return [...text.matchAll(re)].map((m) => ({ payload: m[1], script: decodeEncodedCommand(m[1]) }));
}

/** Classifies the scripts hidden inside -EncodedCommand payloads; undecodable payloads are violations. */
function encodedViolations(text: string, extraReadOnly: string[], depth: number): string[] {
  const out: string[] = [];
  for (const e of embeddedEncodedCommands(text)) {
    if (e.script === undefined) {
      out.push(`undecodable -EncodedCommand payload '${e.payload.slice(0, 24)}${e.payload.length > 24 ? '...' : ''}' (cannot be verified)`);
    } else if (depth >= 4) {
      out.push('-EncodedCommand nested too deeply (cannot be verified)');
    } else {
      for (const v of classifyPowerShellAt(e.script, extraReadOnly, depth + 1).violations) out.push(`in -EncodedCommand: ${v}`);
    }
  }
  return out;
}

export function classifyPowerShell(script: string, extraReadOnly: string[] = []): CommandClassification {
  return classifyPowerShellAt(script, extraReadOnly, 0);
}

function classifyPowerShellAt(script: string, extraReadOnly: string[], depth: number): CommandClassification {
  const violations: string[] = [];
  const extra = new Set(extraReadOnly.map((c) => c.toLowerCase()));
  const code = stripSingleQuoted(stripPsComments(script));

  // A script hidden in -EncodedCommand is decoded and classified, so encoding cannot smuggle a write past the guard.
  // Scanned before single-quoted strings are blanked: `pwsh -enc '<b64>'` must not hide its payload.
  violations.push(...encodedViolations(stripPsComments(script), extraReadOnly, depth));

  const cmdletRe = /(?<![\w$.:\\/-])([a-z]+)-([a-z][a-z0-9]*)\b/gi;
  for (const m of code.matchAll(cmdletRe)) {
    const verb = m[1].toLowerCase();
    if (!PS_APPROVED_VERBS.has(verb)) continue;
    const cmdlet = `${m[1]}-${m[2]}`;
    const lc = cmdlet.toLowerCase();
    if (PS_READ_ONLY_VERBS.has(verb) || PS_READ_ONLY_CMDLETS.has(lc) || extra.has(lc)) continue;
    violations.push(
      PS_DESTRUCTIVE_VERBS.has(verb)
        ? `destructive cmdlet '${cmdlet}'`
        : `cmdlet '${cmdlet}' is not on the read-only allow-list`,
    );
  }

  const aliasRe = new RegExp(
    `(?:^|[;|&({\\n])\\s*(?:&\\s*)?(${PS_DANGEROUS_COMMANDS.map((c) => c.replace('.', '\\.')).join('|')})(?=\\s|$|;)(?!\\s*=)`,
    'gim',
  );
  for (const m of code.matchAll(aliasRe)) {
    if (extra.has(m[1].toLowerCase())) continue;
    violations.push(`state-changing alias/executable '${m[1]}'`);
  }

  for (const re of PS_DANGEROUS_DOTNET) {
    const m = re.exec(code);
    if (m && !violations.some((v) => v.includes(m[0]))) violations.push(`state-changing call '${m[0].trim()}'`);
  }

  // Redirection: check with double-quoted string contents masked ('>' inside "..." is text).
  const noStrings = code.replace(/"(?:`.|[^"`])*"/g, '""').replace(/-(gt|ge|lt|le)\b/gi, '');
  for (const m of noStrings.matchAll(/[0-9*]?>>?\s*(\S+)/g)) {
    const target = m[1];
    if (/^(\$null|&\d|&$)/i.test(target)) continue;
    violations.push(`output redirection to '${target}'`);
  }

  return { readOnly: violations.length === 0, violations: dedupe(violations) };
}

// ---------------------------------------------------------------------------------------------
// POSIX shell (SSH)
// ---------------------------------------------------------------------------------------------

interface ShellRule {
  re: RegExp;
  reason: string;
}

/** Each rule is applied to a single simple command (after splitting on ; && || | newline and $( ) / backticks). */
const SHELL_RULES: ShellRule[] = [
  { re: /^(rm|rmdir|unlink|shred|wipefs|blkdiscard|truncate)\b/, reason: 'deletes or wipes data' },
  { re: /^dd\b.*\bof=/, reason: "dd with of= writes to a file or device" },
  { re: /^mkfs(\.\w+)?\b|^mke2fs\b|^mkswap\b|^mkdosfs\b/, reason: 'creates a filesystem' },
  { re: /^(shutdown|reboot|poweroff|halt|telinit)\b/, reason: 'powers off or reboots the host' },
  { re: /^init\s+[06]\b/, reason: 'powers off or reboots the host' },
  { re: /^systemctl\b.*\b(stop|disable|mask|kill|restart|try-restart|reload-or-restart|poweroff|reboot|halt|isolate|rescue|emergency|kexec|suspend|hibernate|set-default|edit|daemon-reload|start|enable|reset-failed)\b/, reason: 'changes service or system state' },
  { re: /^service\s+\S+\s+(stop|restart|start|reload|force-reload)\b/, reason: 'changes service state' },
  { re: /^(kill|pkill|killall|skill)\b/, reason: 'terminates processes' },
  { re: /^(fdisk|sfdisk|gdisk|sgdisk|cfdisk|parted)\b(?!.*(\s-l\b|\s--list\b|\sprint\b|\s-d\b|\s--dump\b|\s-p\b|\s--print\b))/, reason: 'edits the partition table' },
  { re: /^(lv|vg|pv)(create|remove|reduce|extend|resize|change|rename|convert|merge|split|import|export|move)\b/, reason: 'changes LVM configuration' },
  { re: /^mdadm\b.*(--create|--stop|--remove|--fail|--zero-superblock|--grow|--add|-[CSrfa]\b)/, reason: 'changes software RAID' },
  { re: /^(mv|cp|install|ln|chmod|chown|chgrp|chattr|setfacl|touch|mkdir|rsync|tar\s+(-\w*x|--extract|x))\b/, reason: 'writes to the filesystem' },
  { re: /^(umount|swapoff|swapon|losetup|zpool|zfs\s+(destroy|create|set|rollback))\b/, reason: 'changes storage state' },
  // `cryptsetup status <name>` is the only read-only use the inventory needs (§4b).
  { re: /^cryptsetup\b(?!\s+status\s+\S+\s*$)/, reason: 'changes storage state' },
  { re: /^mokutil\b(?!\s+(--sb-state|--list-enrolled|--list-new|--list-delete)\s*$)/, reason: 'changes Secure Boot / MOK state' },
  { re: /^realm\s+(join|leave|permit|deny|renew)\b/, reason: 'changes domain membership' },
  { re: /^mount\s+\S/, reason: 'mounts a filesystem' },
  { re: /^(useradd|userdel|usermod|groupadd|groupdel|passwd|chpasswd|visudo)\b/, reason: 'changes accounts' },
  { re: /^sed\b.*\s-(i|-in-place)\b/, reason: 'edits a file in place' },
  { re: /^tee\b/, reason: 'writes to a file' },
  { re: /^(apt|apt-get|yum|dnf|zypper|rpm|dpkg|snap|pip|npm)\b.*\b(install|remove|purge|erase|upgrade|update|autoremove|-i\b|-e\b|-U\b)/, reason: 'changes installed packages' },
  { re: /^crontab\s+-(r|e)\b|^crontab\s+\S+$/, reason: 'changes scheduled jobs' },
  { re: /^(iptables|ip6tables|nft|firewall-cmd|ufw)\b(?!.*\s(-L|-S|--list|list|status|--state)\b)/, reason: 'changes the firewall' },
  { re: /^ip\s+(-\S+\s+)*(link|addr|address|route|neigh|rule)\s+(set|add|del|delete|flush|change|replace)\b/, reason: 'changes network configuration' },
  { re: /^(ifdown|ifup|nmcli\s+.*\b(down|up|delete|modify|add)\b)/, reason: 'changes network configuration' },
  { re: /^sysctl\b.*(\s-w\b|=)/, reason: 'changes kernel parameters' },
  { re: /^(modprobe\s+-r|rmmod|insmod)\b/, reason: 'changes kernel modules' },
  { re: /^hostname\s+[^-\s]/, reason: 'changes the hostname' },
  { re: /^hostnamectl\s+set/, reason: 'changes the hostname' },
  { re: /^(timedatectl|localectl)\s+set/, reason: 'changes system settings' },
  { re: /^hdparm\b.*(--security|--trim|-z\b|--write|--fwdownload)/, reason: 'writes to a disk' },
  { re: /^(grub2?-install|grub2?-mkconfig|update-grub|efibootmgr\s+.*-[cBbo]\b|dracut|mkinitrd|update-initramfs)/, reason: 'changes boot configuration' },
  { re: /^(eval|exec|source|\.)\s/, reason: 'executes dynamic code (cannot be verified)' },
  { re: /^(bash|sh|zsh|dash|python\d?|perl|ruby)\s+-c\b/, reason: 'executes dynamic code (cannot be verified)' },
];

const SUDO_PREFIX = /^(sudo|doas)(\s+-[a-zA-Z]+(\s+\S+)?)*\s+/;
const ENV_PREFIX = /^(\w+=\S*\s+)+/;
const WRAPPER_PREFIX = /^((command|nice|ionice|nohup|env)(\s+\w+=\S*)*|timeout\s+\S+|stdbuf\s+\S+)\s+/;

/** Removes `2>/dev/null`, `>&2`, `2>&1`, `> file`, `< file` from a simple command (targets are checked separately). */
export function stripRedirections(simple: string): string {
  return simple.replace(/\s*(?:\d|&)?>>?\s*(?:&\d|[^\s;|&)]+)/g, '').replace(/\s*<\s*\S+/g, '').trim();
}

/**
 * Commands the Linux inventory adapter may run as `sudo -n <cmd>` (IMPLEMENTATION_PLAN.md §4b).
 * Everything else under sudo/doas is treated as a write, so elevated rights can never be used for
 * anything but these read-only reports.
 */
export const SUDO_READ_ONLY_ALLOW_LIST: ReadonlyArray<{ name: string; re: RegExp }> = [
  // --dump-bin writes a file.
  { name: 'dmidecode', re: /^dmidecode(?!.*--dump-bin)(\s|$)/ },
  { name: 'lvs', re: /^lvs(\s|$)/ },
  { name: 'vgs', re: /^vgs(\s|$)/ },
  { name: 'pvs', re: /^pvs(\s|$)/ },
  // Any other mdadm mode flag is rejected by the mdadm SHELL_RULE (checked in classifySudo).
  { name: 'mdadm --detail', re: /^mdadm\s+(--detail|-D)(\s|$)/ },
  { name: 'cryptsetup status', re: /^cryptsetup\s+status\s+\S+$/ },
];

/**
 * Classifies a simple command that starts with sudo/doas. Returns undefined when it does not,
 * a violation string when it is refused, or null for an allow-listed `sudo -n` read-only command.
 */
export function classifySudo(simple: string): string | null | undefined {
  const cmd = stripRedirections(simple);
  if (/^doas(\s|$)/.test(cmd)) return `'doas' is not allowed (only 'sudo -n' with an allow-listed read-only command)`;
  if (!/^sudo(\s|$)/.test(cmd)) return undefined;
  const m = /^sudo\s+-n\s+(?:--\s+)?(.+)$/.exec(cmd);
  if (!m) {
    return `'${cmd.split(/\s+/).slice(0, 3).join(' ')}' uses sudo without exactly '-n' (could prompt for or read a password)`;
  }
  const inner = m[1].trim();
  if (!SUDO_READ_ONLY_ALLOW_LIST.some((a) => a.re.test(inner))) {
    return `'sudo -n ${inner.split(/\s+/).slice(0, 2).join(' ')}' runs a command that is not on the sudo read-only allow-list`;
  }
  const mdadmWrite = SHELL_RULES.find((r) => r.re.source.startsWith('^mdadm'));
  if (mdadmWrite && mdadmWrite.re.test(inner)) return `'sudo -n ${inner.split(/\s+/).slice(0, 3).join(' ')}' ${mdadmWrite.reason}`;
  return null;
}

/** Replaces the content of quoted strings so operators inside quotes are not parsed. */
function maskQuotes(cmd: string): string {
  return cmd.replace(/'[^']*'/g, "''").replace(/"(?:\\.|[^"\\])*"/g, '""');
}

export function splitShellCommands(command: string): string[] {
  const masked = maskQuotes(command)
    // `2>&1`, `>&2`, `&>/dev/null` are redirections, not the `&` operator.
    .replace(/>&/g, '>')
    .replace(/&>/g, '>')
    .replace(/\$\(/g, ';')
    .replace(/`/g, ';')
    .replace(/\)/g, ';');
  return masked
    .split(/\|\||&&|[;|\n&]/)
    .map((c) => c.trim())
    .filter((c) => c.length > 0 && c !== '{' && c !== '}' && c !== '(');
}

export function classifyShell(command: string, extraReadOnly: string[] = []): CommandClassification {
  const violations: string[] = [];
  const allowed = extraReadOnly.map((c) => c.trim());

  const masked = maskQuotes(command);
  // File redirection: anything other than >/dev/null, 2>&1, >&2.
  // The target stops at a command separator: `lvs 2>/dev/null; echo` redirects to '/dev/null'.
  for (const m of masked.matchAll(/(\d?)>>?\s*(&\d|[^\s;|&)]+)/g)) {
    const target = m[2];
    if (target.startsWith('&') || target === '/dev/null') continue;
    violations.push(`redirects output to '${target}'`);
  }

  for (const raw of splitShellCommands(command)) {
    let simple = stripRedirections(raw.replace(ENV_PREFIX, '').trim());
    // nohup / timeout 5 / env X=1 ... must not hide the real command (or a sudo).
    for (let prev = ''; prev !== simple; ) {
      prev = simple;
      simple = simple.replace(WRAPPER_PREFIX, '').replace(ENV_PREFIX, '');
    }
    if (allowed.some((a) => simple === a || simple.startsWith(a + ' '))) continue;
    // sudo/doas: only `sudo -n <allow-listed read-only command>` (M2, §4b) is accepted.
    const sudo = classifySudo(simple);
    if (sudo === null) continue;
    if (sudo !== undefined) {
      violations.push(sudo);
      continue;
    }
    simple = simple.replace(SUDO_PREFIX, '');
    for (const rule of SHELL_RULES) {
      if (rule.re.test(simple)) {
        violations.push(`'${simple.split(/\s+/).slice(0, 3).join(' ')}' ${rule.reason}`);
        break;
      }
    }
  }

  // `powershell -EncodedCommand <b64>` over SSH (Windows OpenSSH): classify the decoded PowerShell.
  violations.push(...encodedViolations(command, [], 0));

  // /proc and /sys writes via echo are already caught by redirection; sysrq is called out explicitly.
  if (/sysrq-trigger/.test(command) && !violations.length) violations.push('touches /proc/sysrq-trigger');

  return { readOnly: violations.length === 0, violations: dedupe(violations) };
}

function dedupe(list: string[]): string[] {
  return [...new Set(list)];
}
