import { createHyperVInventorySnapshot, inventorySnapshotFingerprint, isInventorySnapshotFresh, stableSerialize } from './hyperv-inventory-snapshot';

const sourceHost = { capturedAt: '2026-12-01T10:00:00.000Z', host: { id: 'source', freeRamGb: 32, credentialId: 'secret-ref' }, switches: [{ name: 'old' }] };
const targetHost = { capturedAt: '2026-12-01T10:00:01.000Z', host: { id: 'target', freeRamGb: 64, password: 'must-not-persist' }, switches: [{ name: 'new' }] };
const vm = { capturedAt: '2026-12-01T10:00:02.000Z', host: { id: 'source' }, vm: { id: 'vm-1', hostId: 'source', vmName: 'finance', memoryAssignedGb: 8 } };

describe('Hyper-V inventory snapshot integrity', () => {
  it('gives identical inventory content the same fingerprint despite capture timestamps', () => {
    const first = createHyperVInventorySnapshot({ capturedAt: '2026-12-01T10:00:00.000Z', sourceHost, targetHost, vms: [vm] });
    const second = createHyperVInventorySnapshot({ capturedAt: '2026-12-01T11:00:00.000Z', sourceHost: { ...sourceHost, capturedAt: '2026-12-01T11:00:00.000Z' }, targetHost: { ...targetHost, capturedAt: '2026-12-01T11:00:01.000Z' }, vms: [{ ...vm, capturedAt: '2026-12-01T11:00:02.000Z' }] });
    expect(first.fingerprint).toBe(second.fingerprint);
  });

  it('changes the fingerprint when VM configuration changes', () => {
    const first = createHyperVInventorySnapshot({ sourceHost, targetHost, vms: [vm] });
    const changed = createHyperVInventorySnapshot({ sourceHost, targetHost, vms: [{ ...vm, vm: { ...vm.vm, memoryAssignedGb: 16 } }] });
    expect(changed.fingerprint).not.toBe(first.fingerprint);
  });

  it('removes credential and secret fields from persisted evidence', () => {
    const snapshot = createHyperVInventorySnapshot({ sourceHost, targetHost, vms: [vm] });
    const serialized = stableSerialize(snapshot);
    expect(serialized).not.toMatch(/credentialId|password|secret|token/i);
    expect(snapshot.source).toBe('migration-center');
    expect(snapshot.sourceCapturedAt).toHaveLength(3);
  });

  it('reports stale snapshots without mutating the evidence', () => {
    const snapshot = createHyperVInventorySnapshot({ capturedAt: '2026-11-01T00:00:00.000Z', sourceHost, targetHost, vms: [vm] });
    const before = stableSerialize(snapshot);
    expect(isInventorySnapshotFresh(snapshot, new Date('2026-12-01T00:00:00.000Z'))).toBe(false);
    expect(stableSerialize(snapshot)).toBe(before);
    expect(inventorySnapshotFingerprint(snapshot)).toBe(snapshot.fingerprint);
  });
});
