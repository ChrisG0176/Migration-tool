'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { api } from '@/lib/api-client';
import { WizardStepper } from '@/components/ui/WizardStepper';
import { StatusBadge } from '@/components/ui/StatusBadge';

interface MigrationProject {
  id: string;
  name: string;
  scenario: string;
  status: string;
  sourceEnvironmentType: string;
  targetEnvironmentType: string;
}

interface HyperVHost {
  id: string;
  hostname: string | null;
  address: string;
  vmCount: number;
}

interface StandaloneServer {
  id: string;
  hostname: string | null;
  address: string;
  osFamily: string | null;
  ipAddresses: string[];
}

interface WizardState {
  projectId: string;
  projectName: string;
  scenario: string;
  sourceType: string;
  targetType: string;
  selectedSourceIds: string[];
  planNotes: string;
}

const WIZARD_STEPS = [
  { title: 'Project', description: 'Select or create project' },
  { title: 'Source', description: 'Select source resources' },
  { title: 'Target', description: 'Configure target' },
  { title: 'Plan', description: 'Review migration plan' },
  { title: 'Execute', description: 'Start migration' },
];

const SCENARIOS = [
  { value: 'onprem-to-onprem', label: 'On-Prem → On-Prem' },
  { value: 'onprem-to-cloud', label: 'On-Prem → Cloud' },
  { value: 'onprem-to-datacenter', label: 'On-Prem → Datacenter' },
  { value: 'cloud-to-cloud', label: 'Cloud → Cloud' },
  { value: 'cloud-to-onprem', label: 'Cloud → On-Prem' },
];

const ENV_TYPES = ['physical', 'hyperv', 'vmware', 'azure', 'aws', 'gcp', 'datacenter'];

export default function MigrationWizardPage() {
  const t = useTranslations('migrationCenter');
  const qc = useQueryClient();
  const [step, setStep] = useState(0);
  const [mode, setMode] = useState<'select' | 'create'>('select');

  const [state, setState] = useState<WizardState>({
    projectId: '',
    projectName: '',
    scenario: 'onprem-to-cloud',
    sourceType: 'hyperv',
    targetType: 'azure',
    selectedSourceIds: [],
    planNotes: '',
  });

  const projectsQuery = useQuery<MigrationProject[]>({
    queryKey: ['migration-center', 'projects'],
    queryFn: () => api.get('/migration-center/migration-projects'),
  });

  const hyperVHostsQuery = useQuery<HyperVHost[]>({
    queryKey: ['migration-center', 'hyperv-hosts'],
    queryFn: () => api.get('/migration-center/hyperv-inventory/hosts'),
    enabled: state.sourceType === 'hyperv',
  });

  const standaloneServersQuery = useQuery<StandaloneServer[]>({
    queryKey: ['migration-center', 'standalone-servers'],
    queryFn: () => api.get('/migration-center/standalone-inventory/servers'),
    enabled: state.sourceType === 'physical',
  });

  const createProjectMutation = useMutation({
    mutationFn: () =>
      api.post<MigrationProject>('/migration-center/migration-projects', {
        name: state.projectName,
        scenario: state.scenario,
        sourceEnvironmentType: state.sourceType,
        targetEnvironmentType: state.targetType,
      }),
    onSuccess: (project) => {
      setState((s) => ({ ...s, projectId: project.id }));
      qc.invalidateQueries({ queryKey: ['migration-center', 'projects'] });
      setStep(1);
    },
  });

  const executeMutation = useMutation({
    mutationFn: () =>
      api.post(`/migration-center/projects/${state.projectId}/execute`, {
        notes: state.planNotes,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['migration-center', 'executions'] });
    },
  });

  const stepsWithStatus = WIZARD_STEPS.map((s, i) => ({
    ...s,
    completed: i < step,
  }));

  const toggleSourceId = (id: string) => {
    setState((prev) => ({
      ...prev,
      selectedSourceIds: prev.selectedSourceIds.includes(id)
        ? prev.selectedSourceIds.filter((x) => x !== id)
        : [...prev.selectedSourceIds, id],
    }));
  };

  const selectedProject = projectsQuery.data?.find((p) => p.id === state.projectId);

  return (
    <div className="space-y-6">
      <WizardStepper steps={stepsWithStatus} currentStep={step} />

      <div className="rounded-xl border border-gray-200 bg-white p-6 dark:border-gray-800 dark:bg-gray-900">
        {/* Step 0: Project */}
        {step === 0 && (
          <div className="space-y-4">
            <h2 className="text-base font-semibold text-gray-900 dark:text-white">Select or Create a Migration Project</h2>
            <div className="flex gap-2">
              {(['select', 'create'] as const).map((m) => (
                <button
                  key={m}
                  onClick={() => setMode(m)}
                  className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                    mode === m
                      ? 'bg-brand-600 text-white'
                      : 'bg-gray-100 text-gray-600 hover:bg-gray-200 dark:bg-gray-800 dark:text-gray-300'
                  }`}
                >
                  {m === 'select' ? 'Select existing' : 'Create new'}
                </button>
              ))}
            </div>

            {mode === 'select' ? (
              <div className="space-y-2">
                {projectsQuery.data?.map((p) => (
                  <button
                    key={p.id}
                    onClick={() => setState((s) => ({ ...s, projectId: p.id }))}
                    className={`w-full flex items-center justify-between rounded-lg border px-4 py-3 text-left transition-colors ${
                      state.projectId === p.id
                        ? 'border-brand-500 bg-brand-50 dark:border-brand-400 dark:bg-brand-900/20'
                        : 'border-gray-200 hover:border-gray-300 dark:border-gray-700 dark:hover:border-gray-600'
                    }`}
                  >
                    <div>
                      <p className="text-sm font-medium text-gray-900 dark:text-white">{p.name}</p>
                      <p className="text-xs text-gray-500">{p.scenario} · {p.sourceEnvironmentType} → {p.targetEnvironmentType}</p>
                    </div>
                    <StatusBadge status={p.status} size="sm" />
                  </button>
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="text"
                  value={state.projectName}
                  onChange={(e) => setState((s) => ({ ...s, projectName: e.target.value }))}
                  placeholder={t('projectName')}
                  className="col-span-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                />
                <select
                  value={state.scenario}
                  onChange={(e) => setState((s) => ({ ...s, scenario: e.target.value }))}
                  className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                >
                  {SCENARIOS.map((sc) => (
                    <option key={sc.value} value={sc.value}>{sc.label}</option>
                  ))}
                </select>
                <select
                  value={state.sourceType}
                  onChange={(e) => setState((s) => ({ ...s, sourceType: e.target.value }))}
                  className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                >
                  {ENV_TYPES.map((e) => <option key={e} value={e}>Source: {e}</option>)}
                </select>
                <select
                  value={state.targetType}
                  onChange={(e) => setState((s) => ({ ...s, targetType: e.target.value }))}
                  className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                >
                  {ENV_TYPES.map((e) => <option key={e} value={e}>Target: {e}</option>)}
                </select>
              </div>
            )}
          </div>
        )}

        {/* Step 1: Source */}
        {step === 1 && (
          <div className="space-y-4">
            <h2 className="text-base font-semibold text-gray-900 dark:text-white">Select Source Resources</h2>
            <p className="text-sm text-gray-500">
              Source type: <strong>{state.sourceType}</strong>. Select the resources to include in this migration.
            </p>

            {state.sourceType === 'hyperv' && (
              <div className="space-y-2">
                {hyperVHostsQuery.data?.map((h) => (
                  <label key={h.id} className="flex cursor-pointer items-center gap-3 rounded-lg border border-gray-200 px-4 py-3 hover:bg-gray-50 dark:border-gray-700 dark:hover:bg-gray-800">
                    <input
                      type="checkbox"
                      checked={state.selectedSourceIds.includes(h.id)}
                      onChange={() => toggleSourceId(h.id)}
                      className="h-4 w-4 rounded border-gray-300"
                    />
                    <div>
                      <p className="text-sm font-medium text-gray-900 dark:text-white">{h.hostname ?? h.address}</p>
                      <p className="text-xs text-gray-500">{h.address} · {h.vmCount} VMs</p>
                    </div>
                  </label>
                ))}
                {!hyperVHostsQuery.data?.length && (
                  <p className="text-sm text-gray-400">No Hyper-V hosts discovered. Go to Discovery first.</p>
                )}
              </div>
            )}

            {state.sourceType === 'physical' && (
              <div className="space-y-2">
                {standaloneServersQuery.data?.map((s) => (
                  <label key={s.id} className="flex cursor-pointer items-center gap-3 rounded-lg border border-gray-200 px-4 py-3 hover:bg-gray-50 dark:border-gray-700 dark:hover:bg-gray-800">
                    <input
                      type="checkbox"
                      checked={state.selectedSourceIds.includes(s.id)}
                      onChange={() => toggleSourceId(s.id)}
                      className="h-4 w-4 rounded border-gray-300"
                    />
                    <div>
                      <p className="text-sm font-medium text-gray-900 dark:text-white">{s.hostname}</p>
                      <p className="text-xs text-gray-500">{s.ipAddresses[0] ?? s.address} · {s.osFamily ?? 'OS not discovered'}</p>
                    </div>
                  </label>
                ))}
                {!standaloneServersQuery.data?.length && (
                  <p className="text-sm text-gray-400">No servers discovered. Go to Discovery first.</p>
                )}
              </div>
            )}
          </div>
        )}

        {/* Step 2: Target */}
        {step === 2 && (
          <div className="space-y-4">
            <h2 className="text-base font-semibold text-gray-900 dark:text-white">Configure Target Environment</h2>
            <div className="rounded-lg border border-gray-200 bg-gray-50 p-4 dark:border-gray-700 dark:bg-gray-800">
              <p className="text-sm text-gray-600 dark:text-gray-300">
                Target type: <strong>{state.targetType}</strong>
              </p>
              <p className="mt-1 text-xs text-gray-400">
                Detailed target configuration (subscriptions, resource groups, VNets, etc.) will be handled by the respective migration service based on the selected resources.
              </p>
            </div>
          </div>
        )}

        {/* Step 3: Plan */}
        {step === 3 && (
          <div className="space-y-4">
            <h2 className="text-base font-semibold text-gray-900 dark:text-white">Review Migration Plan</h2>
            <div className="space-y-3">
              <div className="rounded-lg border border-gray-200 p-4 dark:border-gray-700">
                <p className="text-xs font-medium uppercase text-gray-400">Project</p>
                <p className="mt-1 text-sm text-gray-900 dark:text-white">{selectedProject?.name ?? state.projectName}</p>
              </div>
              <div className="rounded-lg border border-gray-200 p-4 dark:border-gray-700">
                <p className="text-xs font-medium uppercase text-gray-400">Scenario</p>
                <p className="mt-1 text-sm text-gray-900 dark:text-white">{state.scenario}</p>
              </div>
              <div className="rounded-lg border border-gray-200 p-4 dark:border-gray-700">
                <p className="text-xs font-medium uppercase text-gray-400">Route</p>
                <p className="mt-1 text-sm text-gray-900 dark:text-white">{state.sourceType} → {state.targetType}</p>
              </div>
              <div className="rounded-lg border border-gray-200 p-4 dark:border-gray-700">
                <p className="text-xs font-medium uppercase text-gray-400">Selected Resources</p>
                <p className="mt-1 text-sm text-gray-900 dark:text-white">{state.selectedSourceIds.length} item(s)</p>
              </div>
              <textarea
                value={state.planNotes}
                onChange={(e) => setState((s) => ({ ...s, planNotes: e.target.value }))}
                placeholder="Optional notes for this migration..."
                rows={3}
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white"
              />
            </div>
          </div>
        )}

        {/* Step 4: Execute */}
        {step === 4 && (
          <div className="space-y-4">
            <h2 className="text-base font-semibold text-gray-900 dark:text-white">Execute Migration</h2>
            {executeMutation.isSuccess ? (
              <div className="rounded-lg bg-green-50 px-4 py-3 text-sm text-green-700 dark:bg-green-900/20 dark:text-green-300">
                Migration execution started. Track progress in the Monitoring tab.
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-sm text-gray-600 dark:text-gray-400">
                  Ready to execute the migration for project <strong>{selectedProject?.name ?? state.projectName}</strong>.
                  This will begin the 12-phase migration workflow.
                </p>
                {executeMutation.isError && (
                  <div className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700 dark:bg-red-900/20 dark:text-red-300">
                    Failed to start execution. Please verify the project configuration and try again.
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Navigation */}
      <div className="flex justify-between">
        <button
          onClick={() => setStep((s) => Math.max(0, s - 1))}
          disabled={step === 0}
          className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-30 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-800"
        >
          Back
        </button>

        {step < 4 ? (
          <button
            onClick={() => {
              if (step === 0 && mode === 'create' && state.projectName) {
                createProjectMutation.mutate();
              } else {
                setStep((s) => s + 1);
              }
            }}
            disabled={createProjectMutation.isPending || (step === 0 && mode === 'select' && !state.projectId)}
            className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
          >
            {createProjectMutation.isPending ? 'Creating...' : 'Next'}
          </button>
        ) : (
          <button
            onClick={() => executeMutation.mutate()}
            disabled={!state.projectId || executeMutation.isPending || executeMutation.isSuccess}
            className="rounded-lg bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-50"
          >
            {executeMutation.isPending ? 'Starting...' : 'Execute Migration'}
          </button>
        )}
      </div>
    </div>
  );
}
