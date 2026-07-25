import { ValidationPipe, BadRequestException, ArgumentMetadata } from '@nestjs/common';
import { CreateSnapshotDto } from '../src/topology/dto/create-snapshot.dto';

const metadata: ArgumentMetadata = { type: 'body', metatype: CreateSnapshotDto, data: '' };

const VALID_PAYLOAD = {
  projectId: 'proj-1',
  label: 'pre-migration checkpoint',
  graphData: { nodes: [], edges: [], metadata: { layout: 'hierarchical', activeLayer: 'l2' } },
};

describe('CreateSnapshotDto (ValidationPipe boundary)', () => {
  const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });

  it('accepts a valid payload without snapshotType', async () => {
    const result = await pipe.transform(VALID_PAYLOAD, metadata);
    expect(result.label).toBe('pre-migration checkpoint');
    expect(result.snapshotType).toBeUndefined();
  });

  it('accepts every documented snapshotType value', async () => {
    for (const snapshotType of ['source', 'target', 'checkpoint', 'auto']) {
      const result = await pipe.transform({ ...VALID_PAYLOAD, snapshotType }, metadata);
      expect(result.snapshotType).toBe(snapshotType);
    }
  });

  it('rejects a snapshotType value outside the known enum', async () => {
    // Previously this field was just @IsOptional() @IsString(), so any
    // string passed validation and was force-cast (`as any`) straight into
    // the entity's SnapshotType-typed jsonb-adjacent column.
    await expect(
      pipe.transform({ ...VALID_PAYLOAD, snapshotType: 'not-a-real-type' }, metadata),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects a missing graphData', async () => {
    const { graphData: _graphData, ...rest } = VALID_PAYLOAD;
    await expect(pipe.transform(rest, metadata)).rejects.toThrow(BadRequestException);
  });
});
