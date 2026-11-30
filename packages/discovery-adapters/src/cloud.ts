// Cloud discovery adapters are kept behind an explicit sub-path because vCenter uses ESM-only
// node-fetch. Consumers that do not need cloud discovery can load the main entry without pulling
// that dependency into their Jest/runtime graph (M2-10).
export * from './adapters/azure.adapter';
export * from './adapters/aws.adapter';
export * from './adapters/vcenter.adapter';
