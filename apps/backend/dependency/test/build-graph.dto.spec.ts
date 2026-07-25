import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { BuildGraphDto } from '../src/dependency/dto/build-graph.dto';

describe('BuildGraphDto', () => {
  it('accepts valid nodes and edges arrays', async () => {
    const dto = plainToInstance(BuildGraphDto, {
      nodes: [{ assetId: 'a1', assetType: 'server', hostname: 'web-01', criticality: 'high' }],
      edges: [{ sourceId: 'a1', targetId: 'a2', dependencyType: 'network' }],
    });
    const errors = await validate(dto);
    expect(errors).toHaveLength(0);
  });

  it('rejects a non-array nodes field', async () => {
    const dto = plainToInstance(BuildGraphDto, { nodes: 'not-an-array', edges: [] });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'nodes')).toBe(true);
  });

  it('rejects a missing edges field', async () => {
    const dto = plainToInstance(BuildGraphDto, { nodes: [] });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'edges')).toBe(true);
  });
});
