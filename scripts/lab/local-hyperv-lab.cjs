#!/usr/bin/env node
/**
 * Local Hyper-V lab run (M1-08 / M2-07 / M3 evidence on a developer workstation).
 *
 * READ-ONLY. It only calls the discovery adapters (which refuse any write cmdlet before sending)
 * and the pure assessment rules. It never creates, changes, starts, stops or deletes anything.
 *
 * Run it yourself in your own terminal so the password never passes through Claude:
 *   $env:PWT_LAB_USER = 'pwt-lab'                       # local account in "Hyper-V Administrators" + "Remote Management Users"
 *   $env:PWT_LAB_PASSWORD = Read-Host -AsSecureString | ConvertFrom-SecureString -AsPlainText
 *   node scripts/lab/local-hyperv-lab.cjs [--host 127.0.0.1] [--port 5986] [--scheme https] [--insecure] [--wrong-password]
 *
 * --insecure          accept the self-signed WinRM HTTPS certificate (lab only).
 * --wrong-password    additionally checks that one wrong password gives errorType 'auth' (one failed logon).
 *
 * Output: .lab-evidence/local-hyperv-<timestamp>.json (git-ignored; contains machine details,
 * never the password). A short summary is printed.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');

const ROOT = path.resolve(__dirname, '..', '..');
const { HyperVAdapter, WindowsInventoryAdapter } = require(path.join(ROOT, 'packages/discovery-adapters/dist'));
const rules = require(path.join(ROOT, 'packages/assessment-rules/dist'));

function arg(name, dflt) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : dflt;
}
const flag = (name) => process.argv.includes(`--${name}`);

// 127.0.0.1, not 'localhost': 'localhost' resolves to ::1 first, and a listener bound to
// IP:127.0.0.1 resets IPv6 connections (seen in the first lab run, ECONNRESET).
const host = arg('host', '127.0.0.1');
const scheme = arg('scheme', 'https');
const port = Number(arg('port', scheme === 'https' ? '5986' : '5985'));
const verifyCert = !flag('insecure');
const username = process.env.PWT_LAB_USER;
const password = process.env.PWT_LAB_PASSWORD;
const domain = process.env.PWT_LAB_DOMAIN || undefined;
if (!username || !password) {
  console.error('Set PWT_LAB_USER and PWT_LAB_PASSWORD in your own terminal first (see the header of this script).');
  process.exit(2);
}
// localhost is refused by the target policy unless the dev-only loopback exception is set.
const allowLoopback = true;

/** Removes the password from any string or object before it is printed or stored. */
function scrub(value) {
  const s = JSON.stringify(value, null, 2);
  return JSON.parse(s.split(password).join('***'));
}
async function step(name, fn) {
  const started = Date.now();
  try {
    const result = await fn();
    // HyperVAdapter.testConnection reports failures as {ok:false, errorType, message} instead of throwing.
    if (result && result.ok === false) {
      return { step: name, ok: false, ms: Date.now() - started, errorType: result.errorType, message: result.message };
    }
    return { step: name, ok: true, ms: Date.now() - started, result };
  } catch (err) {
    return { step: name, ok: false, ms: Date.now() - started, errorType: err && err.errorType ? err.errorType : 'unknown', message: String(err && err.message ? err.message : err) };
  }
}

(async () => {
  const creds = { username, password, domain, winrmScheme: scheme, winrmPort: port, verifyCert, timeout: 60 };
  const hv = new HyperVAdapter();
  const steps = [];

  steps.push(await step('hyperv.test-connection', () => hv.testConnection(host, creds, { allowLoopback })));
  const d1 = await step('hyperv.discover#1', () => hv.discover(host, creds, { allowLoopback }));
  steps.push(d1);
  const d2 = await step('hyperv.discover#2', () => hv.discover(host, creds, { allowLoopback }));
  steps.push(d2);

  if (d1.ok && d2.ok) {
    const ids1 = d1.result.vms.map((v) => v.vmId).sort();
    const ids2 = d2.result.vms.map((v) => v.vmId).sort();
    steps.push({ step: 'hyperv.vm-ids-stable', ok: JSON.stringify(ids1) === JSON.stringify(ids2), result: { first: ids1, second: ids2 } });
    steps.push({
      step: 'assessment.v2v-disks', ok: true,
      result: d1.result.vms.map((vm) => ({ vm: vm.name, findings: rules.assessHyperVVmDisks(vm.disks) })),
    });
  }

  if (flag('wrong-password')) {
    const w = await step('hyperv.wrong-password', () =>
      hv.testConnection(host, { ...creds, password: `${password}-wrong-${Date.now()}` }, { allowLoopback }));
    // The expected outcome is a refused logon typed as 'auth' (one failed attempt, no retry).
    steps.push({ ...w, ok: !w.ok && w.errorType === 'auth', expected: 'errorType auth' });
  }

  // The workstation itself as a "physical" Windows source (P2V preflight against the local Hyper-V host).
  const win = new WindowsInventoryAdapter({ address: host, credentials: { username, password, domain }, port, winrmScheme: scheme, verifyCert, allowLoopback, timeoutSeconds: 60 });
  steps.push(await step('physical.test-connection', () => win.testConnection()));
  const p = await step('physical.discover', () => win.discover());
  steps.push(p);
  if (p.ok) {
    steps.push({ step: 'assessment.physical', ok: true, result: rules.evaluatePhysical(p.result) });
    if (d1.ok) {
      const gen = p.result.firmware.bootMode === 'uefi' ? 2 : p.result.firmware.bootMode === 'bios' ? 1 : null;
      steps.push({
        step: 'assessment.physical-to-hyperv', ok: true,
        result: rules.evaluatePhysicalToHyperV({
          source: p.result,
          target: d1.result.host,
          requestedGeneration: gen,
          targetSwitchNames: d1.result.switches.map((s) => s.name),
        }),
      });
    }
  }

  const evidence = scrub({
    kind: 'local-hyperv-lab', version: 1, recordedAt: new Date().toISOString(),
    node: process.version, host, scheme, port, verifyCert, username, readOnly: true, steps,
  });
  const dir = path.join(ROOT, '.lab-evidence');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `local-hyperv-${evidence.recordedAt.replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(file, JSON.stringify(evidence, null, 2));
  const sha = createHash('sha256').update(fs.readFileSync(file)).digest('hex');

  console.log(`\nLocal Hyper-V lab run (read-only) — ${host}:${port}/${scheme}`);
  for (const s of evidence.steps) {
    const extra = s.ok ? '' : `  ${s.errorType}: ${s.message}`;
    const count = Array.isArray(s.result) ? `  (${s.result.length} items)` : '';
    console.log(`  ${s.ok ? 'OK  ' : 'FAIL'} ${s.step}${s.ms !== undefined ? ` ${s.ms} ms` : ''}${count}${extra}`);
  }
  console.log(`\nEvidence: ${file}\nSHA-256:  ${sha}`);
})().catch((err) => {
  console.error(String(err && err.message ? err.message : err).split(password).join('***'));
  process.exit(1);
});
