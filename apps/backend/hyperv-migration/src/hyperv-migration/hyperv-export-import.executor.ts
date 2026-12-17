import { Injectable, Optional } from '@nestjs/common';
import { InternalServiceClient } from '@pwt-ms/internal-auth';
import { WinRmClient, type WinRmExecutor } from '@pwt-ms/discovery-adapters';
import type { HyperVMigrationPlan } from '@pwt-ms/types';
import {
  executeExportImport,
  type ExportImportCheckpoint,
  type ExportImportExecutionResult,
  type ExportImportVm,
  type HyperVRemoteCommandExecutor,
} from './hyperv-export-import.strategy';
import { HyperVExportImportError } from './hyperv-export-import.strategy';

export interface HyperVExportImportExecutionAdapter {
  execute(plan: HyperVMigrationPlan, checkpoint: ExportImportCheckpoint | null): Promise<ExportImportExecutionResult>;
  validate(plan: HyperVMigrationPlan): Promise<void>;
}

/** Injectable boundary used by the queue worker; tests provide a fake adapter. */
export abstract class HyperVExportImportAdapter implements HyperVExportImportExecutionAdapter {
  abstract execute(plan: HyperVMigrationPlan, checkpoint: ExportImportCheckpoint | null): Promise<ExportImportExecutionResult>;
  abstract validate(plan: HyperVMigrationPlan): Promise<void>;
}

interface HostSnapshot { host: { id: string; address?: string; credentialId?: string; winrmScheme?: 'http' | 'https'; winrmPort?: number; verifyCert?: boolean } }
interface VmSnapshot { vm: { id: string; hostId: string; vmName?: string } }
interface ResolvedCredential { username: string; domain?: string | null; secret: string }

/**
 * Production adapter. It resolves managed credentials immediately before use,
 * creates one WinRM client per host, and never performs source deletion or
 * destination overwrite. It is intentionally not considered lab evidence.
 */
@Injectable()
export class HyperVExportImportExecutor extends HyperVExportImportAdapter {
  constructor(@Optional() private readonly inventoryClient?: InternalServiceClient) { super(); }

  async execute(plan: HyperVMigrationPlan, checkpoint: ExportImportCheckpoint | null): Promise<ExportImportExecutionResult> {
    const { vms, source, target } = await this.resolve(plan);
    const sourceClient = await this.clientFor(source, plan.tenantId ?? undefined);
    const targetClient = await this.clientFor(target, plan.tenantId ?? undefined);
    const vmInputs: ExportImportVm[] = vms.map((snapshot) => {
      const name = snapshot.vm.vmName;
      if (!name) throw new HyperVExportImportError(`VM ${snapshot.vm.id} has no stable Hyper-V name`, checkpoint);
      const base = `${plan.transferPath!.replace(/[\\/]$/, '')}\\${snapshot.vm.id}`;
      return { vmId: snapshot.vm.id, vmName: name, exportPath: base, importPath: base };
    });
    const executor: HyperVRemoteCommandExecutor = {
      execute: async (role, script) => (role === 'source' ? sourceClient : targetClient).executePowerShell(script),
    };
    try {
      return await executeExportImport(vmInputs, executor, checkpoint);
    } finally {
      sourceClient.close?.();
      targetClient.close?.();
    }
  }

  async validate(plan: HyperVMigrationPlan): Promise<void> {
    const { vms, target } = await this.resolve(plan);
    const client = await this.clientFor(target, plan.tenantId ?? undefined);
    try {
      for (const snapshot of vms) {
        if (!snapshot.vm.vmName) throw new Error(`VM ${snapshot.vm.id} has no stable Hyper-V name`);
        const result = await client.executePowerShell(`$ErrorActionPreference = 'Stop'; if (-not (Get-VM -Name '${snapshot.vm.vmName.replace(/'/g, "''")}' -ErrorAction SilentlyContinue)) { throw 'Imported VM not found' }`);
        if (result.exitCode !== 0) throw new Error(`Post-migration validation failed for VM ${snapshot.vm.id}`);
      }
    } finally { client.close?.(); }
  }

  private async resolve(plan: HyperVMigrationPlan): Promise<{ source: HostSnapshot; target: HostSnapshot; vms: VmSnapshot[] }> {
    if (!this.inventoryClient) throw new Error('Hyper-V execution adapter is not configured with inventory access');
    if (plan.method !== 'export-import') throw new Error(`No executor is registered for Hyper-V method '${plan.method}'`);
    if (!plan.transferPath) throw new Error('Export/import execution requires a transfer path');
    const [source, target, ...vms] = await Promise.all([
      this.inventoryClient.get<HostSnapshot>('migration-center', `/migration-center/internal/inventory/hyperv/hosts/${encodeURIComponent(plan.sourceHostId)}`, plan.tenantId ? { query: { tenantId: plan.tenantId } } : {}),
      this.inventoryClient.get<HostSnapshot>('migration-center', `/migration-center/internal/inventory/hyperv/hosts/${encodeURIComponent(plan.targetHostId)}`, plan.tenantId ? { query: { tenantId: plan.tenantId } } : {}),
      ...plan.vmIds.map((id) => this.inventoryClient!.get<VmSnapshot>('migration-center', `/migration-center/internal/inventory/hyperv/vms/${encodeURIComponent(id)}`, plan.tenantId ? { query: { tenantId: plan.tenantId } } : {})),
    ]);
    if (source.host.id !== plan.sourceHostId || target.host.id !== plan.targetHostId || vms.length !== plan.vmIds.length || vms.some((v) => v.vm.hostId !== plan.sourceHostId)) {
      throw new Error('Hyper-V execution refused: inventory capability evidence does not match the plan');
    }
    return { source, target, vms };
  }

  private async clientFor(snapshot: HostSnapshot, tenantId?: string): Promise<WinRmExecutor> {
    if (!this.inventoryClient || !snapshot.host.address || !snapshot.host.credentialId) throw new Error('Hyper-V execution refused: host address or managed credential is unavailable');
    const credential = await this.inventoryClient.get<ResolvedCredential>('migration-center', `/migration-center/internal/credentials/${encodeURIComponent(snapshot.host.credentialId)}/secret`, { query: { purpose: 'hyperv-export-import', ...(tenantId ? { tenantId } : {}) } });
    if (!credential.username || !credential.secret) throw new Error('Hyper-V execution refused: managed credential is incomplete');
    return WinRmClient.fromCredentials({ hostAddress: snapshot.host.address, username: credential.username, password: credential.secret, domain: credential.domain ?? undefined, port: snapshot.host.winrmPort, scheme: snapshot.host.winrmScheme, verifyCert: snapshot.host.verifyCert ?? true });
  }
}
