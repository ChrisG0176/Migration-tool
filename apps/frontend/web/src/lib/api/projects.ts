import { api } from '@/lib/api-client';

/** Subset of `GET /migration-center/migration-projects` used for project selection (ADR-010 path). */
export interface MigrationProjectSummary {
  id: string;
  name: string;
  status?: string;
}

export function listMigrationProjects(): Promise<MigrationProjectSummary[]> {
  return api.get<MigrationProjectSummary[]>('/migration-center/migration-projects');
}
