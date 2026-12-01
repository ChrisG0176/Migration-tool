import { buildCapabilityProbeScript, WinRmHyperVCapabilityProbe } from './hyperv-capability-probe';

describe('Hyper-V capability probe', () => {
  it('builds a read-only script and safely quotes VM names', () => {
    const script = buildCapabilityProbeScript(["Finance's VM"]);
    expect(script).toContain("Get-VMHost");
    expect(script).toContain("Get-VMSwitch");
    expect(script).toContain("'Finance''s VM' | ForEach-Object { Get-VM -Name $_");
    expect(script).not.toMatch(/Export-VM|Import-VM|Remove-VM|Stop-VM|Start-VM|Move-VM|Set-VM/i);
  });

  it('fails closed without managed inventory access', async () => {
    const probe = new WinRmHyperVCapabilityProbe(undefined);
    const result = await probe.probe({ method: 'export-import', id: 'p', sourceHostId: 's', targetHostId: 't', vmIds: [], storageMapping: [], networkMapping: [] } as any, {} as any, {} as any, []);
    expect(result).toMatchObject({ result: 'unknown', evidence: { evidenceAvailable: false } });
  });
});
