import type { AssessmentFindingV1, HyperVVmDiskInventoryV1 } from '@pwt-ms/types';

const RULE_ID = 'v2v.disk.format';
const RULE_VERSION = 1;

function finding(
  result: AssessmentFindingV1['result'],
  severity: AssessmentFindingV1['severity'],
  title: string,
  explanation: string,
  evidence: Record<string, unknown>,
  correctiveActions: string[],
): AssessmentFindingV1 {
  return { ruleId: RULE_ID, ruleVersion: RULE_VERSION, result, severity, title, explanation, evidence, correctiveActions, ref: null };
}

/**
 * Evaluates the disk formats that a V2V executor must handle before it can
 * offer a migration strategy. It intentionally does not inspect the source
 * filesystem or claim that a live Hyper-V host can convert a chain.
 */
export function assessHyperVVmDisks(disks: readonly HyperVVmDiskInventoryV1[]): AssessmentFindingV1[] {
  if (disks.length === 0) {
    return [finding('unknown', 'warning', 'V2V disk format could not be assessed', 'The VM inventory contains no disks, so the migration format and parent-chain checks cannot run.', { diskCount: 0 }, ['Refresh VM inventory and confirm that all disks are visible before planning the migration.'])];
  }

  const findings: AssessmentFindingV1[] = [];
  for (const disk of disks) {
    const evidence = { format: disk.format, vhdType: disk.vhdType, path: disk.path, parentPath: disk.parentPath, isPassThrough: disk.isPassThrough };
    if (disk.isPassThrough) {
      findings.push(finding('fail', 'blocker', 'Pass-through disk requires a separate migration strategy', 'Pass-through disks are not portable VHD/VHDX files and cannot be handled by the file-based V2V executor.', evidence, ['Convert the workload to a supported virtual disk on a copy, or select a separately validated pass-through migration procedure.']));
      continue;
    }
    if (disk.format === 'VHDSet') {
      findings.push(finding('fail', 'blocker', 'VHD Set is not supported by the initial V2V executor', 'VHD Set/shared virtual disks require coordinated shared-disk semantics that the initial file-based V2V strategies do not implement.', evidence, ['Use a dedicated shared-disk migration procedure and verify cluster semantics in a lab before migration.']));
      continue;
    }
    if (disk.format === 'Unknown' || disk.vhdType === 'Unknown') {
      findings.push(finding('unknown', 'warning', 'V2V disk format is unknown', 'The inventory did not identify the virtual disk format or type, so conversion and chain safety cannot be proven.', evidence, ['Refresh Hyper-V inventory with disk metadata enabled before selecting a migration strategy.']));
      continue;
    }
    if (disk.vhdType === 'Differencing') {
      findings.push(disk.parentPath
        ? finding('fail', 'blocker', 'Differencing disk chain requires flattening before V2V', 'The disk has a parent chain. The initial executor does not copy and validate parent/child chains atomically, so it must not offer this disk as a normal file migration.', evidence, ['Merge or flatten the chain on a copy, then re-discover the resulting fixed or dynamic VHD/VHDX before migration.'])
        : finding('unknown', 'warning', 'Differencing disk parent is unknown', 'The disk is marked differencing but no parent path was captured; chain completeness cannot be proven.', evidence, ['Refresh inventory and confirm the full parent chain, then flatten it on a copy before migration.']));
    }
  }
  return findings;
}

