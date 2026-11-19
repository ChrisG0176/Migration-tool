'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useQuery } from '@tanstack/react-query';
import { clsx } from 'clsx';
import type { HyperVVMState } from '@pwt-ms/types';
import {
  hypervKeys,
  listHosts,
  listVms,
  type HyperVVmRecord,
  type VmPresenceFilter,
} from '@/lib/api/hyperv';
import { filterVms, formatGb, vmDiskSummary, type VmClientFilter } from '@/lib/hyperv/presentation';
import { DateTimeText, QueryState, Section, Table, ToneBadge, Val, inputClass, tdClass } from './common';

export const VM_STATES: HyperVVMState[] = ['running', 'stopped', 'paused', 'saved', 'off', 'suspended', 'unknown'];

export function vmDetailHref(locale: string, vmId: string) {
  return `/${locale}/migration-center/vms/detail?${new URLSearchParams({ id: vmId }).toString()}`;
}

export function VmStateBadge({ state }: { state: string | null | undefined }) {
  const t = useTranslations('hyperv.vmState');
  const key = state && (VM_STATES as string[]).includes(state) ? (state as HyperVVMState) : 'unknown';
  const tone = key === 'running' ? 'success' : key === 'unknown' ? 'warning' : key === 'paused' || key === 'saved' ? 'info' : 'neutral';
  return <ToneBadge tone={tone}>{t(key)}</ToneBadge>;
}

export function PresenceBadge({ presence }: { presence: string }) {
  const t = useTranslations('hyperv.vms');
  if (presence === 'missing') {
    return <ToneBadge tone="danger" title={t('missingHint')}>{t('missingBadge')}</ToneBadge>;
  }
  return <ToneBadge tone="success">{t('presencePresent')}</ToneBadge>;
}

export function VmInventory({ projectId, initialHostId }: { projectId: string; initialHostId?: string | null }) {
  const t = useTranslations('hyperv');
  const locale = useLocale();
  const [hostId, setHostId] = useState<string>(initialHostId ?? '');
  const [presence, setPresence] = useState<VmPresenceFilter>('present');
  const [filter, setFilter] = useState<VmClientFilter>({ generation: 'all', state: 'all' });

  const hostsQuery = useQuery({ queryKey: hypervKeys.hosts(projectId), queryFn: () => listHosts(projectId) });
  const hostById = useMemo(() => new Map((hostsQuery.data ?? []).map((h) => [h.id, h])), [hostsQuery.data]);
  // Ignore a host id (e.g. from the URL) that does not belong to this project.
  const effectiveHostId = hostsQuery.data && hostId && !hostById.has(hostId) ? '' : hostId;

  const vmQuery = {
    migrationProjectId: projectId,
    hostId: effectiveHostId || undefined,
    presence,
  };
  const query = useQuery({ queryKey: hypervKeys.vms(vmQuery), queryFn: () => listVms(vmQuery) });
  const visible = useMemo(() => filterVms(query.data ?? [], filter), [query.data, filter]);

  const selectCls = `${inputClass} w-auto`;

  return (
    <Section title={t('vms.title')}>
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-xs font-medium text-gray-600 dark:text-gray-400">
          <span className="block">{t('vms.host')}</span>
          <select className={selectCls} value={effectiveHostId} onChange={(e) => setHostId(e.target.value)} disabled={hostsQuery.isLoading}>
            <option value="">{t('vms.allHosts')}</option>
            {(hostsQuery.data ?? []).map((h) => <option key={h.id} value={h.id}>{h.address}</option>)}
          </select>
        </label>
        <label className="space-y-1 text-xs font-medium text-gray-600 dark:text-gray-400">
          <span className="block">{t('vms.presence')}</span>
          <select className={selectCls} value={presence} onChange={(e) => setPresence(e.target.value as VmPresenceFilter)}>
            <option value="present">{t('vms.presencePresent')}</option>
            <option value="missing">{t('vms.presenceMissing')}</option>
            <option value="all">{t('vms.presenceAll')}</option>
          </select>
        </label>
        <label className="space-y-1 text-xs font-medium text-gray-600 dark:text-gray-400">
          <span className="block">{t('vms.generation')}</span>
          <select className={selectCls} value={filter.generation} onChange={(e) => setFilter((f) => ({ ...f, generation: e.target.value as VmClientFilter['generation'] }))}>
            <option value="all">{t('vms.allGenerations')}</option>
            <option value="gen1">{t('vms.gen1')}</option>
            <option value="gen2">{t('vms.gen2')}</option>
          </select>
        </label>
        <label className="space-y-1 text-xs font-medium text-gray-600 dark:text-gray-400">
          <span className="block">{t('vms.state')}</span>
          <select className={selectCls} value={filter.state} onChange={(e) => setFilter((f) => ({ ...f, state: e.target.value }))}>
            <option value="all">{t('vms.allStates')}</option>
            {VM_STATES.map((s) => <option key={s} value={s}>{t(`vmState.${s}`)}</option>)}
          </select>
        </label>
      </div>

      <QueryState
        query={query}
        isEmpty={(d) => d.length === 0}
        emptyMessage={presence === 'present' && !effectiveHostId ? t('vms.emptyNoDiscovery') : t('vms.empty')}
      >
        {(all) => (
          <>
            <p className="mb-2 text-xs text-gray-500">{t('vms.count', { shown: visible.length, total: all.length })}</p>
            {visible.length === 0 ? (
              <p className="py-6 text-center text-sm text-gray-500">{t('vms.empty')}</p>
            ) : (
              <Table
                head={[t('vms.name'), t('vms.host'), t('vms.generation'), t('vms.state'), t('vms.vcpu'), t('vms.memory'), t('vms.configVersion'), t('vms.diskTotal'), t('vms.guestOs'), t('vms.lastSeen')]}
              >
                {visible.map((vm) => (
                  <VmRow key={vm.id} vm={vm} hostLabel={hostById.get(vm.hostId)?.address} locale={locale} />
                ))}
              </Table>
            )}
          </>
        )}
      </QueryState>
    </Section>
  );
}

function VmRow({ vm, hostLabel, locale }: { vm: HyperVVmRecord; hostLabel?: string; locale: string }) {
  const t = useTranslations('hyperv');
  const missing = vm.presence === 'missing';
  const disk = vmDiskSummary(vm, locale);
  return (
    <tr className={clsx(missing && 'bg-red-50/60 dark:bg-red-950/20')}>
      <td className={tdClass}>
        <Link href={vmDetailHref(locale, vm.id)} className={clsx('font-medium text-brand-600 hover:underline dark:text-brand-400', missing && 'line-through decoration-red-400')}>
          {vm.vmName}
        </Link>
        {missing && <div className="mt-1"><PresenceBadge presence="missing" /></div>}
      </td>
      <td className={tdClass}><Val value={hostLabel} fallback={<span className="font-mono text-xs">{vm.hostId}</span>} /></td>
      <td className={tdClass}>{vm.generation === 'gen2' ? '2' : vm.generation === 'gen1' ? '1' : <Val value={null} />}</td>
      <td className={tdClass}><VmStateBadge state={vm.state} /></td>
      <td className={tdClass}><Val value={vm.cpuCount} /></td>
      <td className={`${tdClass} whitespace-nowrap`}><Val value={formatGb(vm.memoryAssignedGb, locale)} />
        {vm.memoryStartupGb !== null && (
          <div className="text-xs text-gray-500">{t('vmDetail.memStartup')}: {formatGb(vm.memoryStartupGb, locale)}</div>
        )}</td>
      <td className={tdClass}><Val value={vm.configurationVersion} /></td>
      <td className={`${tdClass} whitespace-nowrap`}>
        <Val value={disk.total} />
        {disk.diskCount !== null && (
          <div className="text-xs text-gray-500">{t('vms.diskCountValue', { count: disk.diskCount })}</div>
        )}
      </td>
      <td className={tdClass}><Val value={vm.guestOsName} fallback={t('common.notReported')} /></td>
      <td className={tdClass}><DateTimeText value={vm.lastSeenAt} fallback="—" /></td>
    </tr>
  );
}
