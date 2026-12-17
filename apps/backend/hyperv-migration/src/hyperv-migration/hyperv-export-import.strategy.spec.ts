import {
  buildExportCommand,
  buildImportCommand,
  executeExportImport,
  HyperVExportImportError,
  type ExportImportVm,
} from './hyperv-export-import.strategy';

const vm: ExportImportVm = {
  vmId: 'vm-1',
  vmName: "Finance's VM",
  exportPath: 'D:\\Exports\\vm-1',
  importPath: 'D:\\Exports\\vm-1\\Virtual Machines\\vm-1.vmcx',
};

describe('Hyper-V export/import strategy', () => {
  it('builds quoted commands that preserve the source and do not cut over', () => {
    const exportCommand = buildExportCommand(vm);
    const importCommand = buildImportCommand(vm);

    expect(exportCommand).toContain("Export-VM -Name 'Finance''s VM'");
    expect(exportCommand).toContain('Test-Path -LiteralPath');
    expect(exportCommand).not.toContain('-Force');
    expect(importCommand).toContain("Import-VM -Path 'D:\\Exports\\vm-1\\Virtual Machines\\vm-1.vmcx' -Copy -GenerateNewId");
    expect(exportCommand).not.toMatch(/Remove-VM|Stop-VM|Start-VM|Connect-VMNetworkAdapter/);
    expect(importCommand).not.toMatch(/Remove-VM|Stop-VM|Start-VM|Connect-VMNetworkAdapter/);
  });

  it('executes source export before target import and returns durable evidence', async () => {
    const calls: Array<{ role: string; script: string }> = [];
    const result = await executeExportImport([vm], {
      execute: jest.fn(async (role: string, script: string) => {
        calls.push({ role, script });
        return { stdout: '', stderr: '', exitCode: 0 };
      }),
    });

    expect(calls.map((call) => call.role)).toEqual(['source', 'target']);
    expect(result.evidence).toEqual({ strategy: 'export-import', sourcePreserved: true, importedVmIds: ['vm-1'] });
    expect(result.checkpoint).toMatchObject({ phase: 'imported', vmId: 'vm-1', completedVmIds: ['vm-1'] });
  });

  it('retains an exported checkpoint and resumes without exporting again', async () => {
    const execute = jest.fn(async (_role: 'source' | 'target', _script: string) => ({ stdout: '', stderr: '', exitCode: 0 }));
    const executor = { execute };
    const result = await executeExportImport([vm], executor, {
      phase: 'exported', vmId: 'vm-1', completedVmIds: [],
    });

    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0][0]).toBe('target');
    expect(result.evidence.sourcePreserved).toBe(true);
  });

  it('fails with a resumable checkpoint when import fails', async () => {
    const executor = {
      execute: jest.fn()
        .mockResolvedValueOnce({ stdout: '', stderr: '', exitCode: 0 })
        .mockResolvedValueOnce({ stdout: '', stderr: 'access denied', exitCode: 5 }),
    };

    await expect(executeExportImport([vm], executor)).rejects.toMatchObject({
      name: 'HyperVExportImportError',
      checkpoint: { phase: 'exported', vmId: 'vm-1', completedVmIds: [] },
    } satisfies Partial<HyperVExportImportError>);
  });

  it('fails source export before any target command', async () => {
    const execute = jest.fn().mockResolvedValue({ stdout: '', stderr: 'source unavailable', exitCode: 2 });
    await expect(executeExportImport([vm], { execute })).rejects.toMatchObject({
      name: 'HyperVExportImportError', checkpoint: { phase: 'exported', vmId: 'vm-1' },
    });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0][0]).toBe('source');
  });

  it('does not execute a VM already completed in the durable checkpoint', async () => {
    const execute = jest.fn();
    const result = await executeExportImport([vm], { execute }, {
      phase: 'imported', vmId: 'vm-1', completedVmIds: ['vm-1'],
    });
    expect(execute).not.toHaveBeenCalled();
    expect(result.evidence.importedVmIds).toEqual(['vm-1']);
  });

  it('rejects relative or shell-metacharacter paths before remote execution', () => {
    expect(() => buildExportCommand({ ...vm, exportPath: '..\\exports' })).toThrow(/absolute Windows path/);
    expect(() => buildImportCommand({ ...vm, importPath: 'D:\\exports; Remove-VM' })).toThrow(/absolute Windows path/);
  });
});
