/**
 * Export/import V2V execution boundary.
 *
 * The strategy intentionally accepts an injected command boundary rather than
 * creating network clients itself. Secrets and host connection settings stay
 * outside the job payload, while tests can prove the exact remote commands
 * without contacting a Hyper-V host.
 */

export type ExportImportHostRole = 'source' | 'target';

export interface ExportImportVm {
  vmId: string;
  vmName: string;
  exportPath: string;
  importPath: string;
}

export interface HyperVRemoteCommandResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export interface HyperVRemoteCommandExecutor {
  execute(role: ExportImportHostRole, script: string): Promise<HyperVRemoteCommandResult>;
}

export interface ExportImportCheckpoint {
  phase: 'exported' | 'imported';
  vmId: string;
  completedVmIds: string[];
}

export interface ExportImportExecutionResult {
  evidence: {
    strategy: 'export-import';
    sourcePreserved: true;
    importedVmIds: string[];
  };
  checkpoint: ExportImportCheckpoint | null;
}

export class HyperVExportImportError extends Error {
  constructor(
    message: string,
    readonly checkpoint: ExportImportCheckpoint | null,
  ) {
    super(message);
    this.name = 'HyperVExportImportError';
  }
}

function powershellLiteral(value: string, label: string): string {
  if (!value || /[\0\r\n]/.test(value)) throw new Error(`${label} must be a non-empty single-line value`);
  return `'${value.replace(/'/g, "''")}'`;
}

function windowsPath(value: string, label: string): string {
  if (!/^(?:[A-Za-z]:\\|\\\\)/.test(value) || /[*?<>|;`&$(){}\0]/.test(value)) {
    throw new Error(`${label} must be an absolute Windows path`);
  }
  return powershellLiteral(value, label);
}

export function buildExportCommand(vm: ExportImportVm): string {
  const exportPath = windowsPath(vm.exportPath, 'exportPath');
  return [
    "$ErrorActionPreference = 'Stop'",
    `if (Test-Path -LiteralPath ${exportPath}) { throw 'Export destination already exists; refusing to overwrite it' }`,
    `Export-VM -Name ${powershellLiteral(vm.vmName, 'vmName')} -Path ${exportPath}`,
  ].join('; ');
}

export function buildImportCommand(vm: ExportImportVm): string {
  return [
    "$ErrorActionPreference = 'Stop'",
    `Import-VM -Path ${windowsPath(vm.importPath, 'importPath')} -Copy -GenerateNewId | Out-Null`,
  ].join('; ');
}

/** Execute one VM at a time so every completed export/import pair is resumable. */
export async function executeExportImport(
  vms: readonly ExportImportVm[],
  executor: HyperVRemoteCommandExecutor,
  checkpoint: ExportImportCheckpoint | null = null,
): Promise<ExportImportExecutionResult> {
  const completed = new Set(checkpoint?.completedVmIds ?? []);

  for (const vm of vms) {
    if (completed.has(vm.vmId)) continue;

    let current = checkpoint?.vmId === vm.vmId && checkpoint.phase === 'exported'
      ? checkpoint
      : { phase: 'exported' as const, vmId: vm.vmId, completedVmIds: [...completed] };

    try {
      if (!(checkpoint?.vmId === vm.vmId && checkpoint.phase === 'exported')) {
        const exported = await executor.execute('source', buildExportCommand(vm));
        if (exported.exitCode !== 0) {
          throw new Error(`Export-VM failed for ${vm.vmId} with exit code ${exported.exitCode}`);
        }
      }

      const imported = await executor.execute('target', buildImportCommand(vm));
      if (imported.exitCode !== 0) {
        throw new Error(`Import-VM failed for ${vm.vmId} with exit code ${imported.exitCode}`);
      }

      completed.add(vm.vmId);
      current = { phase: 'imported', vmId: vm.vmId, completedVmIds: [...completed] };
      checkpoint = current;
    } catch (error: unknown) {
      throw new HyperVExportImportError(error instanceof Error ? error.message : String(error), current);
    }
  }

  return {
    evidence: { strategy: 'export-import', sourcePreserved: true, importedVmIds: [...completed] },
    checkpoint,
  };
}
