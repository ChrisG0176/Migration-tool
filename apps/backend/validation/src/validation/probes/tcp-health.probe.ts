import { Injectable } from '@nestjs/common';
import { createConnection, type Socket } from 'node:net';
import type { ValidationProbeResult } from './validation-probe.registry';
import type { MigrationValidationEntity } from '../entities/migration-validation.entity';

interface TcpHealthConfig { host: string; port: number; timeoutMs?: number }
type SocketFactory = (options: { host: string; port: number; timeout: number }, callback: () => void) => Socket;

/** A connect-only probe; targets must be explicitly allowlisted as host:port. */
@Injectable()
export class TcpHealthProbe {
  constructor(
    private readonly connect: SocketFactory = (options, callback) => createConnection(options, callback),
    private readonly allowedTargets = (process.env.PWT_MS_VALIDATION_TCP_ALLOWLIST ?? '')
      .split(',').map((target) => target.trim().toLowerCase()).filter(Boolean),
  ) {}

  async run(validation: MigrationValidationEntity): Promise<ValidationProbeResult> {
    const config = validation.probeConfig as Partial<TcpHealthConfig> | undefined;
    if (typeof config?.host !== 'string' || typeof config.port !== 'number') {
      return this.skipped('tcp-probe-config-missing', 'Not performed: TCP probe configuration is missing.');
    }
    const target = `${config.host.toLowerCase()}:${config.port}`;
    if (!this.allowedTargets.includes(target)) {
      return this.skipped('tcp-probe-target-not-allowlisted', 'Not performed: TCP probe target is not allowlisted.');
    }
    const timeoutMs = config.timeoutMs ?? 5000;
    const startedAt = Date.now();
    await new Promise<void>((resolve, reject) => {
      let socket: Socket | undefined;
      try {
        socket = this.connect({ host: config.host!, port: config.port!, timeout: timeoutMs }, () => {
          socket?.destroy();
          resolve();
        });
        socket.once('error', reject);
        socket.once('timeout', () => { socket?.destroy(); reject(new Error('TCP probe timed out')); });
      } catch (error: unknown) { reject(error); }
    });
    return {
      status: 'passed',
      result: 'TCP health probe connected successfully.',
      evidence: { probe: 'tcp-health', host: config.host, port: config.port, elapsedMs: Date.now() - startedAt },
    };
  }

  private skipped(reason: string, result: string): ValidationProbeResult {
    return { status: 'skipped', result, evidence: { probe: 'tcp-health', reason, probeImplemented: true } };
  }
}
