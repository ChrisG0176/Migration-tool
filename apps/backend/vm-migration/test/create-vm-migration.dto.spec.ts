import { ValidationPipe, BadRequestException, ArgumentMetadata } from '@nestjs/common';
import { CreateVmMigrationDto } from '../src/vm-migration/dto/create-vm-migration.dto';

const metadata: ArgumentMetadata = { type: 'body', metatype: CreateVmMigrationDto, data: '' };

const VALID_PAYLOAD = {
  projectId: 'proj-1',
  sourceVm: {
    hostname: 'vm-server-01',
    hypervisor: 'vmware',
    cpuCount: 4,
    ramGb: 16,
    diskGb: 100,
    osType: 'Windows Server 2019',
  },
  targetSpec: {
    provider: 'aws',
    region: 'us-east-1',
  },
};

describe('CreateVmMigrationDto (ValidationPipe boundary)', () => {
  const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });

  it('accepts a valid payload with a known hypervisor and provider', async () => {
    const result = await pipe.transform(VALID_PAYLOAD, metadata);
    expect(result.sourceVm.hypervisor).toBe('vmware');
    expect(result.targetSpec.provider).toBe('aws');
  });

  it('rejects a sourceVm.hypervisor value outside the known enum', async () => {
    // Previously this field was just @IsString(), so any string (including a
    // typo or a value the entity's storage union doesn't recognize) passed
    // validation and was force-cast (`as any`) straight into a jsonb column.
    await expect(
      pipe.transform(
        { ...VALID_PAYLOAD, sourceVm: { ...VALID_PAYLOAD.sourceVm, hypervisor: 'not-a-real-hypervisor' } },
        metadata,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects a targetSpec.provider value outside the known enum', async () => {
    await expect(
      pipe.transform(
        { ...VALID_PAYLOAD, targetSpec: { ...VALID_PAYLOAD.targetSpec, provider: 'not-a-real-provider' } },
        metadata,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('accepts every documented hypervisor value', async () => {
    for (const hypervisor of ['vmware', 'hyperv', 'kvm', 'other']) {
      const result = await pipe.transform(
        { ...VALID_PAYLOAD, sourceVm: { ...VALID_PAYLOAD.sourceVm, hypervisor } },
        metadata,
      );
      expect(result.sourceVm.hypervisor).toBe(hypervisor);
    }
  });

  it('accepts every documented target provider value', async () => {
    for (const provider of ['aws', 'azure', 'gcp', 'bare-metal']) {
      const result = await pipe.transform(
        { ...VALID_PAYLOAD, targetSpec: { ...VALID_PAYLOAD.targetSpec, provider } },
        metadata,
      );
      expect(result.targetSpec.provider).toBe(provider);
    }
  });
});
