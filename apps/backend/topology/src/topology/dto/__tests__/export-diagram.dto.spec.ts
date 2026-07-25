import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ExportDiagramDto } from '../export-diagram.dto';

describe('ExportDiagramDto', () => {
  it('accepts a valid payload', async () => {
    const dto = plainToInstance(ExportDiagramDto, { snapshotId: 'snap-1', format: 'png' });
    expect(await validate(dto)).toHaveLength(0);
  });

  it('rejects a missing snapshotId', async () => {
    const dto = plainToInstance(ExportDiagramDto, { format: 'png' });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'snapshotId')).toBe(true);
  });

  it('rejects a missing format', async () => {
    const dto = plainToInstance(ExportDiagramDto, { snapshotId: 'snap-1' });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'format')).toBe(true);
  });
});
