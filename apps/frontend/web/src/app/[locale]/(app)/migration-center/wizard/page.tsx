'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { api } from '@/lib/api-client';
import { WizardStepper } from '@/components/ui/WizardStepper';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { usePermissions } from '@/lib/auth/use-permissions';

interface MigrationProject {
  id: string;
  name: string;
  scenario: string;
  subScenario: string;
  status: string;
  sourceEnvironment?: { type?: string };
  targetEnvironment?: { type?: string };
}

interface HyperVHost {
  id: string;
  hostname: string | null;
  address: string;
  vmCount: number;
  storagePools?: Array<{ name: string; path: string }> | null;
}

interface HyperVSwitch {
  name: string;
}

interface StandaloneServer {
  id: string;
  hostname: string | null;
  address: string;
  osFamily: string | null;
  ipAddresses: string[];
}

interface HyperVVm {
  id: string;
  hostId: string;
  vmName: string;
  presence: 'present' | 'missing';
  state: string;
  diskCount: number;
  totalDiskVirtualGb: number | null;
}

interface HyperVPreflightReport {
  planId: string;
  result: 'pass' | 'fail' | 'unknown';
  generatedAt: string;
  checks: Array<{ id: string; result: 'pass' | 'fail' | 'unknown'; summary: string }>;
  strategy: { method: string; eligible: boolean; blockingCheckIds: string[] };
}

interface HyperVPlanDetail {
  id: string;
  status: string;
  engineState?: string;
  executionId?: string | null;
}

interface HyperVPlanStatus {
  id: string;
  status: string;
  engineState: string | null;
  executionId: string | null;
  steps: Array<{ id: string; ordinal: number; kind: string; status: string; attempt: number; checkpointAvailable: boolean; evidenceAvailable: boolean; error: string | null }>;
  events: Array<{ id: string; eventType: string; toState: string; createdAt: string }>;
}

interface WizardState {
  projectId: string;
  projectName: string;
  scenario: 'onprem-to-onprem';
  subScenario: 'hyperv-to-hyperv' | 'physical-to-hyperv';
  selectedSourceIds: string[];
  targetHostId: string;
  selectedVmIds: string[];
  sourceStoragePool: string;
  targetStoragePool: string;
  sourceSwitch: string;
  targetSwitch: string;
  transferPath: string;
  planNotes: string;
}

const WIZARD_STEPS = [
  { title: 'Project', description: 'Select or create project' },
  { title: 'Source', description: 'Select source resources' },
  { title: 'Target', description: 'Configure target' },
  { title: 'Plan', description: 'Review migration plan' },
  { title: 'Handoff', description: 'Route to a concrete migration plan' },
];

const SCENARIOS = [
  { value: 'hyperv-to-hyperv', label: 'Hyper-V → Hyper-V' },
  { value: 'physical-to-hyperv', label: 'Physical → Hyper-V' },
];

export default function MigrationWizardPage() {
  const t = useTranslations('migrationCenter');
  const qc = useQueryClient();
  const [step, setStep] = useState(0);
  const [mode, setMode] = useState<'select' | 'create'>('select');
  const [approvalConfirmation, setApprovalConfirmation] = useState('');
  const [executionConfirmation, setExecutionConfirmation] = useState('');
  const { can } = usePermissions();

  const [state, setState] = useState<WizardState>({
    projectId: '',
    projectName: '',
    scenario: 'onprem-to-onprem',
    subScenario: 'hyperv-to-hyperv',
    selectedSourceIds: [],
    targetHostId: '',
    selectedVmIds: [],
    sourceStoragePool: '',
    targetStoragePool: '',
    sourceSwitch: '',
    targetSwitch: '',
    transferPath: '',
    planNotes: '',
  });

  const projectsQuery = useQuery<MigrationProject[]>({
    queryKey: ['migration-center', 'projects'],
    queryFn: () => api.get('/migration-center/migration-projects'),
  });

  const hyperVHostsQuery = useQuery<HyperVHost[]>({
    queryKey: ['migration-center', 'hyperv-hosts'],
    queryFn: () => api.get('/migration-center/hyperv-inventory/hosts'),
    enabled: state.subScenario === 'hyperv-to-hyperv',
  });

  const standaloneServersQuery = useQuery<StandaloneServer[]>({
    queryKey: ['migration-center', 'standalone-servers'],
    queryFn: () => api.get('/migration-center/standalone-inventory/servers'),
    enabled: state.subScenario === 'physical-to-hyperv',
  });

  const targetHostsQuery = useQuery<HyperVHost[]>({
    queryKey: ['migration-center', 'hyperv-target-hosts'],
    queryFn: () => api.get('/migration-center/hyperv-inventory/hosts'),
  });

  const sourceVmsQuery = useQuery<HyperVVm[]>({
    queryKey: ['migration-center', 'hyperv-source-vms', state.selectedSourceIds[0]],
    queryFn: () => api.get(`/migration-center/hyperv-inventory/vms?hostId=${encodeURIComponent(state.selectedSourceIds[0])}&presence=present`),
    enabled: state.subScenario === 'hyperv-to-hyperv' && state.selectedSourceIds.length === 1,
  });

  const sourceSwitchesQuery = useQuery<HyperVSwitch[]>({
    queryKey: ['migration-center', 'hyperv-source-switches', state.selectedSourceIds[0]],
    queryFn: () => api.get(`/migration-center/hyperv-inventory/hosts/${encodeURIComponent(state.selectedSourceIds[0])}/switches`),
    enabled: state.subScenario === 'hyperv-to-hyperv' && state.selectedSourceIds.length === 1,
  });

  const targetSwitchesQuery = useQuery<HyperVSwitch[]>({
    queryKey: ['migration-center', 'hyperv-target-switches', state.targetHostId],
    queryFn: () => api.get(`/migration-center/hyperv-inventory/hosts/${encodeURIComponent(state.targetHostId)}/switches`),
    enabled: state.subScenario === 'hyperv-to-hyperv' && Boolean(state.targetHostId),
  });

  const createProjectMutation = useMutation({
    mutationFn: () =>
      api.post<MigrationProject>('/migration-center/migration-projects', {
        projectId: `migration-${crypto.randomUUID()}`,
        name: state.projectName,
        scenario: state.scenario,
        subScenario: state.subScenario,
        categories: [state.subScenario === 'hyperv-to-hyperv' ? 'hyperv' : 'standalone-servers'],
        sourceEnvironment: { type: 'on-premises' },
        targetEnvironment: { type: 'on-premises' },
      }),
    onSuccess: (project) => {
      setState((s) => ({ ...s, projectId: project.id }));
      qc.invalidateQueries({ queryKey: ['migration-center', 'projects'] });
      setStep(1);
    },
  });

  const createHyperVPlanMutation = useMutation<{ id: string }, Error>({
    mutationFn: () => {
      const sourceHostId = state.selectedSourceIds[0];
      const storageMapping = state.sourceStoragePool && state.targetStoragePool
        ? [{ sourceStoragePool: state.sourceStoragePool, targetStoragePool: state.targetStoragePool, sourceVmIds: state.selectedVmIds }]
        : [];
      const networkMapping = state.sourceSwitch && state.targetSwitch
        ? [{ sourceSwitch: state.sourceSwitch, targetSwitch: state.targetSwitch }]
        : [];
      return api.post('/hyperv-migration/plans', {
        migrationProjectId: state.projectId,
        sourceHostId,
        targetHostId: state.targetHostId,
        vmIds: state.selectedVmIds,
        method: 'export-import',
        transferPath: state.transferPath.trim(),
        storageMapping,
        networkMapping,
      });
    },
  });

  const preflightQuery = useQuery<HyperVPreflightReport>({
    queryKey: ['migration-center', 'hyperv-plan-preflight', createHyperVPlanMutation.data?.id],
    queryFn: () => api.get(`/hyperv-migration/plans/${encodeURIComponent(createHyperVPlanMutation.data!.id)}/preflight`),
    enabled: Boolean(createHyperVPlanMutation.data?.id),
  });

  const approveHyperVPlanMutation = useMutation({
    mutationFn: (planId: string) => api.post(`/hyperv-migration/plans/${encodeURIComponent(planId)}/approve`, {}),
  });

  const executeHyperVPlanMutation = useMutation<{ jobId: string }, Error, string>({
    mutationFn: (planId: string) => api.post(`/hyperv-migration/plans/${encodeURIComponent(planId)}/execute`, {}),
    onSuccess: () => {
      void planQuery.refetch();
    },
  });

  const planQuery = useQuery<HyperVPlanDetail>({
    queryKey: ['migration-center', 'hyperv-plan', createHyperVPlanMutation.data?.id],
    queryFn: () => api.get(`/hyperv-migration/plans/${encodeURIComponent(createHyperVPlanMutation.data!.id)}`),
    enabled: Boolean(createHyperVPlanMutation.data?.id),
  });

  const planStatusQuery = useQuery<HyperVPlanStatus>({
    queryKey: ['migration-center', 'hyperv-plan-status', createHyperVPlanMutation.data?.id],
    queryFn: () => api.get(`/hyperv-migration/plans/${encodeURIComponent(createHyperVPlanMutation.data!.id)}/status`),
    enabled: Boolean(createHyperVPlanMutation.data?.id),
    refetchInterval: executeHyperVPlanMutation.data?.jobId ? 5_000 : false,
  });

  const pauseHyperVPlanMutation = useMutation({
    mutationFn: (planId: string) => api.post(`/hyperv-migration/plans/${encodeURIComponent(planId)}/pause`, {}),
    onSuccess: () => {
      void planQuery.refetch();
      void planStatusQuery.refetch();
    },
  });

  const resumeHyperVPlanMutation = useMutation<{ jobId: string }, Error, string>({
    mutationFn: (planId: string) => api.post(`/hyperv-migration/plans/${encodeURIComponent(planId)}/resume`, {}),
    onSuccess: () => {
      void planQuery.refetch();
      void planStatusQuery.refetch();
    },
  });

  const stepsWithStatus = WIZARD_STEPS.map((s, i) => ({
    ...s,
    completed: i < step,
  }));

  const toggleSourceId = (id: string) => {
    setState((prev) => ({
      ...prev,
      // A concrete migration plan has one source host/server. Selecting a new
      // source replaces the previous one instead of producing an ambiguous
      // multi-source handoff.
      selectedSourceIds: prev.selectedSourceIds.includes(id) ? [] : [id],
      selectedVmIds: prev.selectedSourceIds.includes(id) ? [] : prev.selectedVmIds,
    }));
  };

  const toggleVmId = (id: string) => {
    setState((prev) => ({
      ...prev,
      selectedVmIds: prev.selectedVmIds.includes(id)
        ? prev.selectedVmIds.filter((x) => x !== id)
        : [...prev.selectedVmIds, id],
    }));
  };

  const selectedProject = projectsQuery.data?.find((p) => p.id === state.projectId);
  const sourceHost = hyperVHostsQuery.data?.find((host) => host.id === state.selectedSourceIds[0]);
  const targetHost = targetHostsQuery.data?.find((host) => host.id === state.targetHostId);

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
                      <p className="text-xs text-gray-500">{p.subScenario} · {p.sourceEnvironment?.type ?? 'source'} → {p.targetEnvironment?.type ?? 'target'}</p>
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
                  value={state.subScenario}
                  onChange={(e) => setState((s) => ({ ...s, subScenario: e.target.value as WizardState['subScenario'] }))}
                  className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                >
                  {SCENARIOS.map((sc) => (
                    <option key={sc.value} value={sc.value}>{sc.label}</option>
                  ))}
                </select>
                <div className="rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-600 dark:border-gray-700 dark:text-gray-300">
                  Target: Hyper-V (on-premises)
                </div>
              </div>
            )}
          </div>
        )}

        {/* Step 1: Source */}
        {step === 1 && (
          <div className="space-y-4">
            <h2 className="text-base font-semibold text-gray-900 dark:text-white">Select Source Resources</h2>
            <p className="text-sm text-gray-500">
              Source type: <strong>{state.subScenario === 'hyperv-to-hyperv' ? 'Hyper-V' : 'Physical server'}</strong>. Select the resources to include in this migration.
            </p>

            {state.subScenario === 'hyperv-to-hyperv' && (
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
                {state.selectedSourceIds.length === 1 && (
                  <div className="space-y-2 border-t border-gray-200 pt-4 dark:border-gray-700">
                    <p className="text-sm font-medium text-gray-700 dark:text-gray-200">Select VMs to migrate</p>
                    {sourceVmsQuery.data?.map((vm) => (
                      <label key={vm.id} className="flex cursor-pointer items-center gap-3 rounded-lg border border-gray-200 px-4 py-3 hover:bg-gray-50 dark:border-gray-700 dark:hover:bg-gray-800">
                        <input
                          type="checkbox"
                          checked={state.selectedVmIds.includes(vm.id)}
                          onChange={() => toggleVmId(vm.id)}
                          className="h-4 w-4 rounded border-gray-300"
                        />
                        <div>
                          <p className="text-sm font-medium text-gray-900 dark:text-white">{vm.vmName}</p>
                          <p className="text-xs text-gray-500">{vm.state} · {vm.diskCount} disk(s) · {vm.totalDiskVirtualGb ?? 'unknown'} GB</p>
                        </div>
                      </label>
                    ))}
                    {!sourceVmsQuery.data?.length && !sourceVmsQuery.isLoading && (
                      <p className="text-sm text-gray-400">No present VMs discovered on this source host.</p>
                    )}
                  </div>
                )}
              </div>
            )}

            {state.subScenario === 'physical-to-hyperv' && (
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
            <p className="text-sm text-gray-500">Select the registered Hyper-V target host. Target capability and storage checks remain mandatory preflight gates.</p>
            <div className="space-y-2">
              {targetHostsQuery.data?.map((h) => (
                <button
                  key={h.id}
                  onClick={() => setState((s) => ({ ...s, targetHostId: h.id }))}
                  className={`w-full rounded-lg border px-4 py-3 text-left transition-colors ${
                    state.targetHostId === h.id
                      ? 'border-brand-500 bg-brand-50 dark:border-brand-400 dark:bg-brand-900/20'
                      : 'border-gray-200 hover:border-gray-300 dark:border-gray-700 dark:hover:border-gray-600'
                  }`}
                >
                  <p className="text-sm font-medium text-gray-900 dark:text-white">{h.hostname ?? h.address}</p>
                  <p className="text-xs text-gray-500">{h.address} · {h.vmCount} VMs</p>
                </button>
              ))}
              {!targetHostsQuery.data?.length && !targetHostsQuery.isLoading && (
                <p className="text-sm text-gray-400">No Hyper-V targets discovered. Register and discover a target first.</p>
              )}
            </div>
            {state.subScenario === 'hyperv-to-hyperv' && state.targetHostId && (
              <div className="space-y-4 border-t border-gray-200 pt-4 dark:border-gray-700">
                <p className="text-sm font-medium text-gray-700 dark:text-gray-200">Map storage and networking</p>
                <div className="grid grid-cols-2 gap-3">
                  <label className="text-xs text-gray-500">
                    Source storage pool
                    <select
                      value={state.sourceStoragePool}
                      onChange={(e) => setState((s) => ({ ...s, sourceStoragePool: e.target.value }))}
                      className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                    >
                      <option value="">Select source pool</option>
                      {(sourceHost?.storagePools ?? []).map((pool) => <option key={pool.name || pool.path} value={pool.name || pool.path}>{pool.name || pool.path}</option>)}
                    </select>
                  </label>
                  <label className="text-xs text-gray-500">
                    Target storage pool
                    <select
                      value={state.targetStoragePool}
                      onChange={(e) => setState((s) => ({ ...s, targetStoragePool: e.target.value }))}
                      className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                    >
                      <option value="">Select target pool</option>
                      {(targetHost?.storagePools ?? []).map((pool) => <option key={pool.name || pool.path} value={pool.name || pool.path}>{pool.name || pool.path}</option>)}
                    </select>
                  </label>
                  <label className="text-xs text-gray-500">
                    Source switch
                    <select
                      value={state.sourceSwitch}
                      onChange={(e) => setState((s) => ({ ...s, sourceSwitch: e.target.value }))}
                      className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                    >
                      <option value="">Select source switch</option>
                      {(sourceSwitchesQuery.data ?? []).map((sw) => <option key={sw.name} value={sw.name}>{sw.name}</option>)}
                    </select>
                  </label>
                  <label className="text-xs text-gray-500">
                    Target switch
                    <select
                      value={state.targetSwitch}
                      onChange={(e) => setState((s) => ({ ...s, targetSwitch: e.target.value }))}
                      className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                    >
                      <option value="">Select target switch</option>
                      {(targetSwitchesQuery.data ?? []).map((sw) => <option key={sw.name} value={sw.name}>{sw.name}</option>)}
                    </select>
                  </label>
                </div>
                <p className="text-xs text-gray-400">Mappings are review data only. The dedicated migration-plan API will validate them again before persistence or execution.</p>
                <label className="block text-xs text-gray-500">
                  Operator-provisioned export/import transfer path
                  <input
                    type="text"
                    value={state.transferPath}
                    onChange={(e) => setState((s) => ({ ...s, transferPath: e.target.value }))}
                    placeholder="\\\\staging-host\\migration-share"
                    className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                  />
                </label>
              </div>
            )}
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
              {state.subScenario === 'hyperv-to-hyperv' && (
                <div className="rounded-lg border border-gray-200 p-4 dark:border-gray-700">
                  <p className="text-xs font-medium uppercase text-gray-400">Mappings</p>
                  <p className="mt-1 text-sm text-gray-900 dark:text-white">Storage: {state.sourceStoragePool || 'not selected'} → {state.targetStoragePool || 'not selected'}</p>
                  <p className="mt-1 text-sm text-gray-900 dark:text-white">Network: {state.sourceSwitch || 'not selected'} → {state.targetSwitch || 'not selected'}</p>
                </div>
              )}
              <div className="rounded-lg border border-gray-200 p-4 dark:border-gray-700">
                <p className="text-xs font-medium uppercase text-gray-400">Scenario</p>
                <p className="mt-1 text-sm text-gray-900 dark:text-white">{SCENARIOS.find((s) => s.value === state.subScenario)?.label}</p>
              </div>
              <div className="rounded-lg border border-gray-200 p-4 dark:border-gray-700">
                <p className="text-xs font-medium uppercase text-gray-400">Route</p>
                <p className="mt-1 text-sm text-gray-900 dark:text-white">{state.subScenario === 'hyperv-to-hyperv' ? 'Hyper-V' : 'Physical server'} → Hyper-V</p>
              </div>
              <div className="rounded-lg border border-gray-200 p-4 dark:border-gray-700">
                <p className="text-xs font-medium uppercase text-gray-400">Selected Resources</p>
                <p className="mt-1 text-sm text-gray-900 dark:text-white">{state.subScenario === 'hyperv-to-hyperv' ? `${state.selectedVmIds.length} VM(s)` : `${state.selectedSourceIds.length} server(s)`}</p>
              </div>
              <div className="rounded-lg border border-gray-200 p-4 dark:border-gray-700">
                <p className="text-xs font-medium uppercase text-gray-400">Target host</p>
                <p className="mt-1 text-sm text-gray-900 dark:text-white">{targetHostsQuery.data?.find((h) => h.id === state.targetHostId)?.hostname ?? 'Not selected'}</p>
              </div>
              {state.subScenario === 'hyperv-to-hyperv' && (
                <div className="rounded-lg border border-gray-200 p-4 dark:border-gray-700">
                  <p className="text-xs font-medium uppercase text-gray-400">Transfer path</p>
                  <p className="mt-1 break-all text-sm text-gray-900 dark:text-white">{state.transferPath || 'Not selected'}</p>
                </div>
              )}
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

        {/* Step 4: Handoff */}
        {step === 4 && (
          <div className="space-y-4">
            <h2 className="text-base font-semibold text-gray-900 dark:text-white">Plan handoff</h2>
            {state.subScenario === 'hyperv-to-hyperv' ? (
              <>
                <p className="text-sm text-gray-600 dark:text-gray-400">
                  Project <strong>{selectedProject?.name ?? state.projectName}</strong> is ready to persist as an export/import plan.
                  The plan will remain pending until an administrator approves it and read-only preflight passes.
                </p>
                {createHyperVPlanMutation.data?.id ? (
                  <div className="space-y-3 rounded-lg border border-green-200 bg-green-50 p-4 text-sm text-green-800 dark:border-green-800 dark:bg-green-900/20 dark:text-green-200">
                    <p>Plan created: {createHyperVPlanMutation.data.id}. Approval and execution are separate protected actions.</p>
                    {planQuery.data && <p className="text-xs">Persisted state: {planQuery.data.status} / {planQuery.data.engineState ?? 'unknown'}{planQuery.data.executionId ? ` · execution ${planQuery.data.executionId}` : ''}</p>}
                    {preflightQuery.isLoading && <p>Evaluating read-only preflight...</p>}
                    {preflightQuery.isError && <p className="text-red-700 dark:text-red-300">Preflight could not be evaluated; execution remains blocked.</p>}
                    {preflightQuery.data && (
                      <div className="space-y-2">
                        <div className="flex items-center gap-2">
                          <span>Read-only preflight:</span>
                          <StatusBadge status={preflightQuery.data.result} size="sm" />
                        </div>
                        <ul className="space-y-1 text-xs">
                          {preflightQuery.data.checks.map((check) => (
                            <li key={check.id}>
                              <span className="font-medium">{check.id}</span>: {check.summary} ({check.result})
                            </li>
                          ))}
                        </ul>
                        <p className="text-xs">{preflightQuery.data.strategy.eligible ? 'Strategy is eligible for the next protected gate.' : `Execution blocked by: ${preflightQuery.data.strategy.blockingCheckIds.join(', ') || 'unknown evidence'}`}</p>
                        <button
                          type="button"
                          onClick={() => preflightQuery.refetch()}
                          className="rounded border border-green-700 px-3 py-1 text-xs font-medium hover:bg-green-100 dark:border-green-300 dark:hover:bg-green-900/40"
                        >
                          Refresh preflight
                        </button>
                        {can('approvePlans') && (
                          <div className="space-y-2 border-t border-green-200 pt-3 dark:border-green-800">
                            <p className="text-xs font-medium">Administrator approval</p>
                            <p className="text-xs">Type the plan ID to confirm that the reviewed plan may enter the approval state. The backend still enforces role, plan hash, tenant scope, and later validation gates.</p>
                            <input
                              type="text"
                              value={approvalConfirmation}
                              onChange={(e) => setApprovalConfirmation(e.target.value)}
                              placeholder={createHyperVPlanMutation.data.id}
                              aria-label="Type plan ID to approve"
                              className="w-full rounded border border-green-700 bg-transparent px-2 py-1 text-xs dark:border-green-300"
                            />
                            <button
                              type="button"
                              onClick={() => approveHyperVPlanMutation.mutate(createHyperVPlanMutation.data!.id)}
                              disabled={approvalConfirmation !== createHyperVPlanMutation.data.id || approveHyperVPlanMutation.isPending}
                              className="rounded border border-green-700 px-3 py-1 text-xs font-medium hover:bg-green-100 disabled:opacity-50 dark:border-green-300 dark:hover:bg-green-900/40"
                            >
                              {approveHyperVPlanMutation.isPending ? 'Approving...' : 'Approve plan'}
                            </button>
                            {approveHyperVPlanMutation.isSuccess && <p className="text-xs">Administrator approval recorded. Execution remains separately gated.</p>}
                            {approveHyperVPlanMutation.isError && <p className="text-xs text-red-700 dark:text-red-300">Approval was rejected; no client-side approval state was assumed.</p>}
                            {approveHyperVPlanMutation.isSuccess && preflightQuery.data.strategy.eligible && (
                              <div className="space-y-2 border-t border-green-200 pt-3 dark:border-green-800">
                                <p className="text-xs font-medium">Explicit execution request</p>
                                <p className="text-xs">Type the exact plan ID again to enqueue execution. The backend will run mandatory validation immediately before any mutating worker operation.</p>
                                <input
                                  type="text"
                                  value={executionConfirmation}
                                  onChange={(e) => setExecutionConfirmation(e.target.value)}
                                  placeholder={createHyperVPlanMutation.data.id}
                                  aria-label="Type plan ID to request execution"
                                  className="w-full rounded border border-green-700 bg-transparent px-2 py-1 text-xs dark:border-green-300"
                                />
                                <button
                                  type="button"
                                  onClick={() => executeHyperVPlanMutation.mutate(createHyperVPlanMutation.data!.id)}
                                  disabled={executionConfirmation !== createHyperVPlanMutation.data.id || executeHyperVPlanMutation.isPending}
                                  className="rounded border border-green-700 px-3 py-1 text-xs font-medium hover:bg-green-100 disabled:opacity-50 dark:border-green-300 dark:hover:bg-green-900/40"
                                >
                                  {executeHyperVPlanMutation.isPending ? 'Requesting execution...' : 'Request migration execution'}
                                </button>
                                {executeHyperVPlanMutation.data?.jobId && <p className="text-xs">Execution queued with job {executeHyperVPlanMutation.data.jobId}. Monitor the plan separately.</p>}
                                {executeHyperVPlanMutation.data?.jobId && <button type="button" onClick={() => planQuery.refetch()} className="rounded border border-green-700 px-3 py-1 text-xs font-medium hover:bg-green-100 dark:border-green-300 dark:hover:bg-green-900/40">Refresh persisted state</button>}
                                {planStatusQuery.data && (
                                  <div className="space-y-1 text-xs">
                                    <p>Persisted execution status: {planStatusQuery.data.status} / {planStatusQuery.data.engineState ?? 'unknown'}</p>
                                    {planStatusQuery.data.steps.map((step) => <p key={step.id}>Step {step.ordinal} ({step.kind}): {step.status}, attempt {step.attempt}{step.error ? ` — ${step.error}` : ''}</p>)}
                                    <p>Events recorded: {planStatusQuery.data.events.length}</p>
                                    {can('operateMigrationPlans') && planStatusQuery.data.status === 'in-progress' && (
                                      <button type="button" onClick={() => pauseHyperVPlanMutation.mutate(createHyperVPlanMutation.data!.id)} disabled={pauseHyperVPlanMutation.isPending} className="rounded border border-yellow-700 px-3 py-1 text-xs font-medium hover:bg-yellow-100 disabled:opacity-50 dark:border-yellow-300 dark:hover:bg-yellow-900/40">
                                        {pauseHyperVPlanMutation.isPending ? 'Pausing...' : 'Pause migration'}
                                      </button>
                                    )}
                                    {can('operateMigrationPlans') && (planStatusQuery.data.status === 'failed' || planStatusQuery.data.status === 'paused') && (
                                      <button type="button" onClick={() => resumeHyperVPlanMutation.mutate(createHyperVPlanMutation.data!.id)} disabled={resumeHyperVPlanMutation.isPending} className="rounded border border-blue-700 px-3 py-1 text-xs font-medium hover:bg-blue-100 disabled:opacity-50 dark:border-blue-300 dark:hover:bg-blue-900/40">
                                        {resumeHyperVPlanMutation.isPending ? 'Resuming...' : 'Resume from checkpoint'}
                                      </button>
                                    )}
                                    {pauseHyperVPlanMutation.isError && <p className="text-red-700 dark:text-red-300">Pause was rejected; persisted state was not assumed.</p>}
                                    {resumeHyperVPlanMutation.isError && <p className="text-red-700 dark:text-red-300">Resume was rejected; persisted state was not assumed.</p>}
                                  </div>
                                )}
                                {executeHyperVPlanMutation.isError && <p className="text-xs text-red-700 dark:text-red-300">Execution was rejected; no client-side success state was assumed.</p>}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  <button
                    onClick={() => createHyperVPlanMutation.mutate()}
                    disabled={createHyperVPlanMutation.isPending || !state.transferPath.trim() || state.targetHostId === state.selectedSourceIds[0]}
                    className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
                  >
                    {createHyperVPlanMutation.isPending ? 'Creating plan...' : 'Create pending V2V plan'}
                  </button>
                )}
              </>
            ) : (
              <p className="text-sm text-gray-600 dark:text-gray-400">
                P2V source selection is captured, but plan creation is disabled until the ADR-008 capture workflow and standalone executor are implemented.
              </p>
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
              } else if (step === 1 && state.selectedSourceIds.length === 1 && (state.subScenario !== 'hyperv-to-hyperv' || state.selectedVmIds.length > 0)) {
                setStep((s) => s + 1);
              } else if (step === 2 && state.targetHostId) {
                setStep((s) => s + 1);
              }
            }}
            disabled={createProjectMutation.isPending || (step === 0 && mode === 'select' && !state.projectId) || (step === 1 && (state.selectedSourceIds.length !== 1 || (state.subScenario === 'hyperv-to-hyperv' && state.selectedVmIds.length === 0))) || (step === 2 && (!state.targetHostId || state.targetHostId === state.selectedSourceIds[0]))}
            className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
          >
            {createProjectMutation.isPending ? 'Creating...' : 'Next'}
          </button>
        ) : (
          <button
            onClick={() => setStep(3)}
            disabled={!state.projectId}
            className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-800"
          >
            Return to plan review
          </button>
        )}
      </div>
    </div>
  );
}
