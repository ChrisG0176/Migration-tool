import type { TargetRule } from '../../target-rule';
import { finding, unknown } from './shared';

const META = { id: 'target.windows.storage-driver', version: 1 } as const;

export const targetWindowsStorageDriverRule: TargetRule = {
  ...META, appliesTo: 'physical-to-hyperv',
  evaluate(input) {
    if (input.source.os.family !== 'windows') return [];
    const controllers = input.source.storageControllers;
    if (controllers.length === 0 || controllers.some((controller) => !controller.driver?.trim())) return [unknown(META, 'Windows storage-driver readiness is unknown', 'One or more Windows storage controllers did not report a driver, so boot compatibility cannot be verified.', { controllerCount: controllers.length, drivers: controllers.map((controller) => controller.driver) })];
    const unsupported = controllers.filter((controller) => controller.driver!.toLowerCase().includes('filter') || controller.driver!.toLowerCase().includes('unknown'));
    if (unsupported.length === 0) return [];
    return [finding(META, {
      result: 'warn', severity: 'warning', title: 'Windows storage stack includes a driver requiring review',
      explanation: 'A storage driver name indicates a filter or unknown driver that may not be present after conversion.',
      evidence: { drivers: unsupported.map((controller) => ({ name: controller.name, driver: controller.driver, type: controller.type })) },
      correctiveActions: ['Review the driver with the OS owner and validate the converted copy in an isolated boot before cutover.'], ref: null,
    })];
  },
};
