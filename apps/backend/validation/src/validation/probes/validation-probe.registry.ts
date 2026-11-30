import { Injectable } from '@nestjs/common';
import type { ValidationStatus } from '@pwt-ms/types';
import type { MigrationValidationEntity } from '../entities/migration-validation.entity';

export interface ValidationProbeResult {
  status: ValidationStatus;
  result: string;
  evidence: Record<string, unknown>;
  actualValue?: string;
}

export type ValidationProbe = (validation: MigrationValidationEntity) => Promise<ValidationProbeResult>;

/**
 * Probe registry boundary for M6. Real WinRM/SSH/guest probes register here;
 * the default is deliberately non-passing until a probe supplies evidence.
 */
@Injectable()
export class ValidationProbeRegistry {
  private readonly probes = new Map<string, ValidationProbe>();

  register(validationType: string, probe: ValidationProbe): void {
    this.probes.set(validationType.trim().toLowerCase(), probe);
  }

  async run(validation: MigrationValidationEntity): Promise<ValidationProbeResult> {
    const probe = this.probes.get(validation.validationType.trim().toLowerCase());
    if (probe) return probe(validation);
    return {
      status: 'skipped',
      result: `Not performed: no automated probe is registered for validation type '${validation.validationType}'. Verify manually.`,
      evidence: {
        probeImplemented: false,
        probeRegistered: false,
        validationType: validation.validationType,
        reason: 'no-probe-registered',
      },
    };
  }
}
