import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import {
  Registry, collectDefaultMetrics,
  Counter, Histogram, Gauge,
  type CounterConfiguration,
  type HistogramConfiguration,
  type GaugeConfiguration,
} from 'prom-client';

@Injectable()
export class MetricsService implements OnModuleInit, OnModuleDestroy {
  readonly registry: Registry;

  readonly httpRequestsTotal: Counter<string>;
  readonly httpRequestDuration: Histogram<string>;
  readonly httpRequestErrors: Counter<string>;
  readonly httpRequestsInFlight: Gauge<string>;

  readonly dbQueryDuration: Histogram<string>;
  readonly dbQueryErrors: Counter<string>;
  readonly dbConnectionPool: Gauge<string>;

  readonly redisCommandDuration: Histogram<string>;
  readonly redisErrors: Counter<string>;

  readonly queueJobsTotal: Counter<string>;
  readonly queueJobDuration: Histogram<string>;
  readonly queueJobFailures: Counter<string>;
  readonly queueJobCounts: Gauge<string>;

  readonly businessOperations: Counter<string>;

  constructor() {
    this.registry = new Registry();

    this.httpRequestsTotal = new Counter({
      name: 'http_requests_total',
      help: 'Total number of HTTP requests',
      labelNames: ['method', 'route', 'status_code'],
      registers: [this.registry],
    } as CounterConfiguration<string>);

    this.httpRequestDuration = new Histogram({
      name: 'http_request_duration_seconds',
      help: 'HTTP request duration in seconds',
      labelNames: ['method', 'route', 'status_code'],
      buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
      registers: [this.registry],
    } as HistogramConfiguration<string>);

    this.httpRequestErrors = new Counter({
      name: 'http_request_errors_total',
      help: 'Total HTTP request errors (5xx)',
      labelNames: ['method', 'route', 'status_code'],
      registers: [this.registry],
    } as CounterConfiguration<string>);

    this.httpRequestsInFlight = new Gauge({
      name: 'http_requests_in_flight',
      help: 'Current in-flight HTTP requests',
      labelNames: ['method'],
      registers: [this.registry],
    } as GaugeConfiguration<string>);

    this.dbQueryDuration = new Histogram({
      name: 'db_query_duration_seconds',
      help: 'Database query duration in seconds',
      labelNames: ['operation', 'entity'],
      buckets: [0.001, 0.005, 0.01, 0.05, 0.1, 0.5, 1, 5],
      registers: [this.registry],
    } as HistogramConfiguration<string>);

    this.dbQueryErrors = new Counter({
      name: 'db_query_errors_total',
      help: 'Total database query errors',
      labelNames: ['operation', 'entity'],
      registers: [this.registry],
    } as CounterConfiguration<string>);

    this.dbConnectionPool = new Gauge({
      name: 'db_connection_pool_size',
      help: 'Database connection pool statistics',
      labelNames: ['state'],
      registers: [this.registry],
    } as GaugeConfiguration<string>);

    this.redisCommandDuration = new Histogram({
      name: 'redis_command_duration_seconds',
      help: 'Redis command duration in seconds',
      labelNames: ['command'],
      buckets: [0.0001, 0.001, 0.005, 0.01, 0.05, 0.1],
      registers: [this.registry],
    } as HistogramConfiguration<string>);

    this.redisErrors = new Counter({
      name: 'redis_errors_total',
      help: 'Total Redis errors',
      labelNames: ['command'],
      registers: [this.registry],
    } as CounterConfiguration<string>);

    this.queueJobsTotal = new Counter({
      name: 'queue_jobs_total',
      help: 'Total queue jobs processed',
      labelNames: ['queue', 'status'],
      registers: [this.registry],
    } as CounterConfiguration<string>);

    this.queueJobDuration = new Histogram({
      name: 'queue_job_duration_seconds',
      help: 'Queue job processing duration in seconds',
      labelNames: ['queue'],
      buckets: [0.1, 0.5, 1, 5, 10, 30, 60, 300],
      registers: [this.registry],
    } as HistogramConfiguration<string>);

    this.queueJobFailures = new Counter({
      name: 'queue_job_failures_total',
      help: 'Total queue job failures',
      labelNames: ['queue', 'reason'],
      registers: [this.registry],
    } as CounterConfiguration<string>);

    this.queueJobCounts = new Gauge({
      name: 'queue_jobs',
      help: 'Current Bull queue job counts by state',
      labelNames: ['queue', 'status'],
      registers: [this.registry],
    } as GaugeConfiguration<string>);

    this.businessOperations = new Counter({
      name: 'business_operations_total',
      help: 'Total business operations by type',
      labelNames: ['operation', 'result'],
      registers: [this.registry],
    } as CounterConfiguration<string>);
  }

  onModuleInit(): void {
    collectDefaultMetrics({
      register: this.registry,
      prefix: 'nodejs_',
      eventLoopMonitoringPrecision: 10,
    });
  }

  onModuleDestroy(): void {
    this.registry.clear();
  }

  async getMetrics(): Promise<string> {
    return this.registry.metrics();
  }

  getContentType(): string {
    return this.registry.contentType;
  }

  observeHttpRequest(method: string, route: string, statusCode: number, durationSeconds: number): void {
    const labels = { method, route, status_code: String(statusCode) };
    this.httpRequestsTotal.inc(labels);
    this.httpRequestDuration.observe(labels, durationSeconds);
    if (statusCode >= 500) this.httpRequestErrors.inc(labels);
  }

  observeDbQuery(operation: string, entity: string, durationSeconds: number, failed = false): void {
    const labels = { operation, entity };
    this.dbQueryDuration.observe(labels, durationSeconds);
    if (failed) this.dbQueryErrors.inc(labels);
  }

  observeQueueJob(queue: string, status: 'completed' | 'failed', durationSeconds: number, reason?: string): void {
    this.queueJobsTotal.inc({ queue, status });
    this.queueJobDuration.observe({ queue }, durationSeconds);
    if (status === 'failed') this.queueJobFailures.inc({ queue, reason: reason ?? 'unknown' });
  }

  observeQueueCounts(queue: string, counts: Record<string, number>): void {
    for (const status of ['waiting', 'active', 'completed', 'failed', 'delayed', 'paused']) {
      this.queueJobCounts.set({ queue, status }, Math.max(0, counts[status] ?? 0));
    }
  }

  recordBusinessOperation(operation: string, result: 'success' | 'failure'): void {
    this.businessOperations.inc({ operation, result });
  }
}
