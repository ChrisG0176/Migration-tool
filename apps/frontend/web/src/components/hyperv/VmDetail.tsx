'use client';

import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { getHost, getRun, getVm, hypervKeys, type HyperVVmDetail } from '@/lib/api/hyperv';
import { firmwareApplies, formatGb } from '@/lib/hyperv/presentation';
import {
  ApiErrorAlert,
  DateTimeText,
  DefinitionList,
  Loading,
  Notice,
  QueryState,
  Section,
  Table,
  TriState,
  Val,
  tdClass,
} from './common';
import { hostDetailHref } from './HostsPanel';
import { RunSummary } from './status';
import { PresenceBadge, VmStateBadge } from './VmInventory';

export function VmDetail({ vmId }: { vmId: string }) {
  const t = useTranslations('hyperv');
  const locale = useLocale();
  const query = useQuery({ queryKey: hypervKeys.vm(vmId), queryFn: () => getVm(vmId) });
  return (
    <div className="space-y-6">
      <Link href={`/${locale}/migration-center/vms`} className="inline-flex items-center gap-1 text-sm text-brand-600 hover:underline dark:text-brand-400">
        <ArrowLeft className="h-4 w-4" aria-hidden /> {t('vmDetail.back')}
      </Link>
      <QueryState query={query}>{(vm) => <VmDetailBody vm={vm} />}</QueryState>
    </div>
  );
}

function VmDetailBody({ vm }: { vm: HyperVVmDetail }) {
  const t = useTranslations('hyperv');
  const locale = useLocale();
  const gb = (v: number | null | undefined) => <Val value={formatGb(v, locale)} />;
  const hostQuery = useQuery({ queryKey: hypervKeys.host(vm.hostId), queryFn: () => getHost(vm.hostId) });
  const fw = vm.firmware ?? {};
  const gen2 = firmwareApplies(vm.generation, fw.generation);
  const generationLabel = vm.generation === 'gen2' ? t('vms.gen2') : vm.generation === 'gen1' ? t('vms.gen1') : null;
  const disks = vm.disks ?? [];
  const nics = vm.nics ?? [];

  return (
    <>
      <Section
        title={
          <span className="flex flex-wrap items-center gap-3">
            <span className="text-lg">{vm.vmName}</span>
            <VmStateBadge state={vm.state} />
            <PresenceBadge presence={vm.presence} />
          </span>
        }
      >
        <div className="space-y-4">
          {vm.presence === 'missing' && <Notice tone="danger">{t('vms.missingHint')}</Notice>}
          <DefinitionList
            items={[
              { label: t('vmDetail.vmId'), value: <span className="font-mono text-xs">{vm.vmId}</span> },
              {
                label: t('vmDetail.host'),
                value: (
                  <Link href={hostDetailHref(locale, vm.hostId)} className="text-brand-600 hover:underline dark:text-brand-400">
                    {hostQuery.data?.address ?? vm.hostId}
                  </Link>
                ),
              },
              { label: t('vmDetail.generation'), value: <Val value={generationLabel} /> },
              { label: t('vmDetail.configVersion'), value: <Val value={vm.configurationVersion} /> },
              { label: t('vmDetail.cpu'), value: <Val value={vm.cpuCount} /> },
              { label: t('vmDetail.processorCompat'), value: <TriState value={vm.processorCompatibilityMode} /> },
              { label: t('vmDetail.dynamicMemory'), value: <TriState value={vm.dynamicMemoryEnabled} /> },
              { label: t('vmDetail.memAssigned'), value: gb(vm.memoryAssignedGb) },
              { label: t('vmDetail.memStartup'), value: gb(vm.memoryStartupGb) },
              ...(vm.dynamicMemoryEnabled
                ? [
                    { label: t('vmDetail.memMin'), value: gb(vm.memoryDynamicMin) },
                    { label: t('vmDetail.memMax'), value: gb(vm.memoryDynamicMax) },
                  ]
                : []),
              { label: t('vmDetail.memDemand'), value: gb(vm.memoryDemandGb) },
              // checkpointCount null = Get-VMSnapshot failed (§4a amendment): never shown as 0.
              { label: t('vmDetail.checkpoints'), value: <Val value={vm.checkpointCount} fallback={t('common.notReadable')} /> },
              {
                label: t('vmDetail.replication'),
                value: vm.replicationState === 'unknown' || !vm.replicationState
                  ? <Val value={null} />
                  : <>{vm.replicationState}{vm.replicationHealth ? ` (${vm.replicationHealth})` : ''}</>,
              },
              { label: t('vmDetail.clustered'), value: <TriState value={vm.isClustered} /> },
              { label: t('vmDetail.integrationServices'), value: <Val value={vm.integrationServicesVersion} /> },
              { label: t('vmDetail.guestOs'), value: <Val value={vm.guestOsName} fallback={t('common.notReported')} /> },
              { label: t('vmDetail.guestOsVersion'), value: <Val value={vm.guestOsVersion} fallback={t('common.notReported')} /> },
              { label: t('vmDetail.lastSeen'), value: <DateTimeText value={vm.lastSeenAt} /> },
            ]}
          />
        </div>
      </Section>

      <Section title={t('vmDetail.firmware')}>
        {!gen2 && vm.generation === 'gen1' ? (
          <div className="space-y-3">
            <Notice tone="info">{t('vmDetail.gen1Firmware')}</Notice>
            <DefinitionList items={[{ label: t('vmDetail.bootOrder'), value: <Val value={(fw.bootOrder ?? []).join(' → ') || null} /> }]} />
          </div>
        ) : (
          <DefinitionList
            items={[
              { label: t('vmDetail.secureBoot'), value: <TriState value={fw.secureBootEnabled} /> },
              { label: t('vmDetail.secureBootTemplate'), value: <Val value={fw.secureBootTemplate} /> },
              { label: t('vmDetail.tpm'), value: <TriState value={fw.tpmEnabled} /> },
              { label: t('vmDetail.bootOrder'), value: <Val value={(fw.bootOrder ?? []).join(' → ') || null} /> },
            ]}
          />
        )}
      </Section>

      <Section title={t('vmDetail.disks')}>
        {disks.length === 0 ? (
          <p className="text-sm text-gray-500">{t('vmDetail.disksEmpty')}</p>
        ) : (
          <Table head={[t('vmDetail.controller'), t('vmDetail.path'), t('vmDetail.format'), t('vmDetail.vhdType'), t('vmDetail.virtualSize'), t('vmDetail.fileSize'), t('vmDetail.parent')]}>
            {disks.map((d) => (
              <tr key={d.id}>
                <td className={`${tdClass} whitespace-nowrap`}>{d.controllerType} {d.controllerNumber}:{d.controllerLocation}</td>
                <td className={`${tdClass} break-all font-mono text-xs`}>
                  {d.isPassThrough ? <span className="font-sans font-medium text-amber-700 dark:text-amber-300">{t('vmDetail.passThrough')}</span> : <Val value={d.path} />}
                </td>
                <td className={tdClass}>{d.format}</td>
                <td className={tdClass}>{d.vhdType}</td>
                <td className={`${tdClass} whitespace-nowrap`}>{d.isPassThrough && d.virtualSizeGb === null ? t('common.notApplicable') : gb(d.virtualSizeGb)}</td>
                <td className={`${tdClass} whitespace-nowrap`}>{d.isPassThrough && d.fileSizeGb === null ? t('common.notApplicable') : gb(d.fileSizeGb)}</td>
                <td className={`${tdClass} break-all font-mono text-xs`}>
                  {d.vhdType === 'Differencing' ? <Val value={d.parentPath} /> : <span className="text-gray-400">—</span>}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Section>

      <Section title={t('vmDetail.nics')}>
        {nics.length === 0 ? (
          <p className="text-sm text-gray-500">{t('vmDetail.nicsEmpty')}</p>
        ) : (
          <Table head={[t('vmDetail.nicName'), t('vmDetail.switch'), t('vmDetail.mac'), t('vmDetail.vlan'), t('vmDetail.ips')]}>
            {nics.map((n) => (
              <tr key={n.id}>
                <td className={tdClass}>{n.name}</td>
                <td className={tdClass}><Val value={n.switchName} fallback={t('vmDetail.notConnected')} /></td>
                <td className={`${tdClass} whitespace-nowrap font-mono text-xs`}>
                  <Val value={n.macAddress} />
                  {n.isStaticMac !== null && (
                    <span className="ml-1 font-sans text-gray-500">({n.isStaticMac ? t('vmDetail.macStatic') : t('vmDetail.macDynamic')})</span>
                  )}
                </td>
                <td className={tdClass}>
                  {n.vlanMode === null ? <Val value={null} />
                    : n.vlanMode === 'Untagged' ? t('vmDetail.vlanUntagged')
                      : <>{n.vlanMode}{n.vlanId !== null ? ` ${n.vlanId}` : ''}</>}
                </td>
                <td className={`${tdClass} font-mono text-xs`}>
                  {n.ipAddresses && n.ipAddresses.length > 0 ? n.ipAddresses.join(', ') : <Val value={null} fallback={t('common.notReported')} />}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Section>

      <Section title={t('vmDetail.lastRun')}>
        {vm.lastRunId ? <LastRun runId={vm.lastRunId} hostId={vm.hostId} /> : <p className="text-sm text-gray-500">{t('vmDetail.noRun')}</p>}
      </Section>
    </>
  );
}

function LastRun({ runId, hostId }: { runId: string; hostId: string }) {
  const t = useTranslations('hyperv');
  const locale = useLocale();
  const query = useQuery({ queryKey: hypervKeys.run(runId), queryFn: () => getRun(runId) });
  return (
    <div className="space-y-2">
      {query.isLoading && <Loading />}
      {query.isError && <ApiErrorAlert error={query.error} onRetry={() => void query.refetch()} />}
      {query.data && <RunSummary run={query.data} />}
      <Link href={`${hostDetailHref(locale, hostId, runId)}#run-${runId}`} className="text-sm text-brand-600 hover:underline dark:text-brand-400">
        {t('vmDetail.openRun')}
      </Link>
    </div>
  );
}
