jest.mock('@pwt-ms/discovery-adapters', () => ({
  WinRmClient: { fromCredentials: jest.fn() },
}));

import { WinRmClient } from '@pwt-ms/discovery-adapters';
import { HyperVExportImportExecutor } from './hyperv-export-import.executor';

describe('HyperVExportImportExecutor', () => {
  it('passes the plan tenant to post-validation credential resolution', async () => {
    const executePowerShell = jest.fn().mockResolvedValue({ stdout: '', stderr: '', exitCode: 0 });
    const close = jest.fn();
    (WinRmClient.fromCredentials as jest.Mock).mockReturnValue({ executePowerShell, close });
    const get = jest.fn()
      .mockResolvedValueOnce({ host: { id: 'source', address: 'source.lab', credentialId: 'cred-source' } })
      .mockResolvedValueOnce({ host: { id: 'target', address: 'target.lab', credentialId: 'cred-target' } })
      .mockResolvedValueOnce({ vm: { id: 'vm-1', hostId: 'source', vmName: 'vm-1' } })
      .mockResolvedValueOnce({ username: 'svc', secret: 'secret' });
    const executor = new HyperVExportImportExecutor({ get } as never);

    await executor.validate({
      id: 'plan-1', tenantId: 'tenant-a', method: 'export-import', sourceHostId: 'source', targetHostId: 'target',
      vmIds: ['vm-1'], transferPath: 'D:\\Transfer',
    } as never);

    expect(get).toHaveBeenLastCalledWith(
      'migration-center',
      '/migration-center/internal/credentials/cred-target/secret',
      { query: { purpose: 'hyperv-export-import', tenantId: 'tenant-a' } },
    );
  });
});
