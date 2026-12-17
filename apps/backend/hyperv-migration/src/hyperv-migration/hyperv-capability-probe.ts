import { Injectable, Optional } from '@nestjs/common';
import { InternalServiceClient } from '@pwt-ms/internal-auth';
import { WinRmClient, type WinRmExecutor } from '@pwt-ms/discovery-adapters';
import type { HyperVMigrationPlan } from '@pwt-ms/types';
import type { InventoryHostSnapshot, InventoryVmSnapshot, PreflightResult } from './hyperv-migration.preflight';

export interface HyperVCapabilityProbeResult {
  result: PreflightResult;
  summary: string;
  evidence: Record<string, unknown>;
}

export interface HyperVCapabilityProbe {
  probe(plan: HyperVMigrationPlan, sourceHost: InventoryHostSnapshot, targetHost: InventoryHostSnapshot, vms: InventoryVmSnapshot[]): Promise<HyperVCapabilityProbeResult>;
}

interface HostConnectionSnapshot extends InventoryHostSnapshot {
  host: InventoryHostSnapshot['host'] & {
    address?: string;
    credentialId?: string;
    winrmScheme?: 'http' | 'https';
    winrmPort?: number;
    verifyCert?: boolean;
  };
}

interface VmConnectionSnapshot extends InventoryVmSnapshot {
  vm: InventoryVmSnapshot['vm'] & { vmName?: string };
}

interface ResolvedCredential { username: string; domain?: string | null; secret: string }

/** Read-only PowerShell used by the capability probe. No VM state is changed. */
export function buildCapabilityProbeScript(vmNames: readonly string[]): string {
  const names = vmNames.map((name) => `'${name.replace(/'/g, "''")}'`).join(',');
  return [
    "$ErrorActionPreference = 'Stop'",
    '$hostInfo = Get-VMHost | Select-Object ComputerName,VirtualMachinePath,VirtualHardDiskPath',
    '$switches = @(Get-VMSwitch | Select-Object Name,SwitchType)',
    `$existing = ${names ? `@(${names} | ForEach-Object { Get-VM -Name $_ -ErrorAction SilentlyContinue | Select-Object Name,Id,State })` : '@()'}`,
    '[pscustomobject]@{ host = $hostInfo; switches = $switches; existingVms = $existing } | ConvertTo-Json -Depth 6 -Compress',
  ].join('; ');
}

@Injectable()
export class WinRmHyperVCapabilityProbe implements HyperVCapabilityProbe {
  constructor(@Optional() private readonly inventoryClient?: InternalServiceClient) {}

  async probe(plan: HyperVMigrationPlan, sourceHost: InventoryHostSnapshot, targetHost: InventoryHostSnapshot, vms: InventoryVmSnapshot[]): Promise<HyperVCapabilityProbeResult> {
    if (!this.inventoryClient) return this.unknown('Managed inventory access is not configured');
    const source = sourceHost as HostConnectionSnapshot;
    const target = targetHost as HostConnectionSnapshot;
    const vmNames = vms.map((item) => (item as VmConnectionSnapshot).vm.vmName);
    if (vmNames.some((name) => !name)) return this.unknown('A planned VM has no stable Hyper-V name for capability validation');

    let sourceClient: WinRmExecutor | undefined;
    let targetClient: WinRmExecutor | undefined;
    try {
      sourceClient = await this.clientFor(source, plan.tenantId ?? undefined);
      targetClient = await this.clientFor(target, plan.tenantId ?? undefined);
      const [sourceResult, targetResult] = await Promise.all([
        sourceClient.executePowerShell(buildCapabilityProbeScript([])),
        targetClient.executePowerShell(buildCapabilityProbeScript(vmNames as string[])),
      ]);
      if (sourceResult.exitCode !== 0 || targetResult.exitCode !== 0) {
        return { result: 'unknown', summary: 'Hyper-V capability probe failed on source or target', evidence: { sourceExitCode: sourceResult.exitCode, targetExitCode: targetResult.exitCode, method: plan.method } };
      }
      const targetEvidence = JSON.parse(targetResult.stdout) as { existingVms?: Array<{ Name?: string }> };
      const collisions = (targetEvidence.existingVms ?? []).map((item) => item.Name).filter((name): name is string => Boolean(name));
      if (collisions.length > 0) {
        return { result: 'fail', summary: 'One or more planned VM names already exist on the target', evidence: { targetNameCollision: true, collisions, method: plan.method } };
      }
      return { result: 'pass', summary: 'Read-only Hyper-V capability and target name-collision probe passed', evidence: { compareVm: 'not-run-before-export', sourceHostReadOnly: true, targetHostReadOnly: true, targetNameCollision: false, method: plan.method } };
    } catch (error: unknown) {
      return this.unknown(error instanceof Error ? error.message : 'Hyper-V capability probe failed');
    } finally {
      sourceClient?.close?.();
      targetClient?.close?.();
    }
  }

  private unknown(summary: string): HyperVCapabilityProbeResult {
    return { result: 'unknown', summary, evidence: { probeImplemented: true, evidenceAvailable: false } };
  }

  private async clientFor(snapshot: HostConnectionSnapshot, tenantId?: string): Promise<WinRmExecutor> {
    if (!this.inventoryClient || !snapshot.host.address || !snapshot.host.credentialId) throw new Error('Hyper-V capability probe requires host address and managed credential');
    const credential = await this.inventoryClient.get<ResolvedCredential>('migration-center', `/migration-center/internal/credentials/${encodeURIComponent(snapshot.host.credentialId)}/secret`, { query: { purpose: 'hyperv-capability-probe', ...(tenantId ? { tenantId } : {}) } });
    if (!credential.username || !credential.secret) throw new Error('Hyper-V capability probe requires a complete managed credential');
    return WinRmClient.fromCredentials({ hostAddress: snapshot.host.address, username: credential.username, password: credential.secret, domain: credential.domain ?? undefined, port: snapshot.host.winrmPort, scheme: snapshot.host.winrmScheme, verifyCert: snapshot.host.verifyCert ?? true });
  }
}
