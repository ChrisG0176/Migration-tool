import type { TargetRule } from '../../target-rule';
import { finding, unknown } from './shared';

const META = { id: 'target.storage.capacity', version: 1 } as const;

export const targetStorageCapacityRule: TargetRule = {
  ...META, appliesTo: 'physical-to-hyperv',
  evaluate(input) {
    const rawRequired = input.source.disks.reduce<number | null>((sum, disk) => {
      if (sum === null || disk.sizeBytes === null) return null;
      return sum + disk.sizeBytes / (1024 ** 3);
    }, 0);
    const headroomPercent = input.storageGrowthHeadroomPercent ?? 20;
    const required = rawRequired === null ? null : rawRequired * (1 + headroomPercent / 100);
    const location = input.targetStoragePath ? input.target.storage.find((x) => x.path.toLowerCase() === input.targetStoragePath!.toLowerCase()) : null;
    const available = location?.freeGb ?? null;
    const evidence = {
      rawRequiredDiskGb: rawRequired,
      storageGrowthHeadroomPercent: headroomPercent,
      requiredDiskGbWithHeadroom: required,
      targetStoragePath: input.targetStoragePath ?? null,
      targetFreeGb: available,
    };
    if (!input.targetStoragePath || required === null || available === null) return [unknown(META, 'Target storage capacity could not be assessed', 'A target storage path and complete source disk sizes are required.', evidence)];
    if (required <= available) return [];
    return [finding(META, {
      result: 'fail', severity: 'blocker', title: 'Target storage is too small',
      explanation: `The source disks require ${required.toFixed(2)} GiB including ${headroomPercent}% growth headroom, but the selected target location has only ${available.toFixed(2)} GiB free.`,
      evidence, correctiveActions: ['Select a target storage location with sufficient free space before creating the VM.'], ref: input.targetStoragePath,
    })];
  },
};
