import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { MigrationRiskAnalysisDto } from '../src/risk-analysis/dto/migration-risk-analysis.dto';

const validPayload = {
  projectName: 'ACME Migration',
  scenario: 'onprem-to-cloud',
  subScenario: 'physical-to-cloud',
  assets: [{ hostname: 'srv-01', assetType: 'server', roles: ['web'], criticality: 'high' }],
  dependencies: [{ source: 'srv-01', target: 'srv-02', type: 'network' }],
  estimatedDowntimeMinutes: 30,
  hasProductionTraffic: true,
  hasClusteredServices: false,
  hasExternalDependencies: true,
};

describe('MigrationRiskAnalysisDto', () => {
  it('accepts a fully valid payload', async () => {
    const dto = plainToInstance(MigrationRiskAnalysisDto, validPayload);
    expect(await validate(dto)).toHaveLength(0);
  });

  it('rejects a missing projectName', async () => {
    const { projectName, ...rest } = validPayload;
    const dto = plainToInstance(MigrationRiskAnalysisDto, rest);
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'projectName')).toBe(true);
  });

  it('rejects a non-array assets field', async () => {
    const dto = plainToInstance(MigrationRiskAnalysisDto, { ...validPayload, assets: 'not-an-array' });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'assets')).toBe(true);
  });

  it('rejects a non-boolean hasProductionTraffic', async () => {
    const dto = plainToInstance(MigrationRiskAnalysisDto, { ...validPayload, hasProductionTraffic: 'yes' });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'hasProductionTraffic')).toBe(true);
  });

  it('rejects a non-numeric estimatedDowntimeMinutes', async () => {
    const dto = plainToInstance(MigrationRiskAnalysisDto, { ...validPayload, estimatedDowntimeMinutes: 'a while' });
    const errors = await validate(dto);
    expect(errors.some((e) => e.property === 'estimatedDowntimeMinutes')).toBe(true);
  });
});
