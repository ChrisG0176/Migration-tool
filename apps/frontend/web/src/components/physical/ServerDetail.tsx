'use client';

import { useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Pencil, Trash2 } from 'lucide-react';
import { clsx } from 'clsx';
import type { PhysicalDiscoveryResultV1, PhysicalDiskV1 } from '@pwt-ms/types';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { listCredentials } from '@/lib/api/credentials';
import {
  deleteServer,
  getServer,
  listServerRuns,
  physicalKeys,
  type PhysicalServerDetail,
} from '@/lib/api/physical';
import { usePermissions } from '@/lib/auth/use-permissions';
import { formatNumber } from '@/lib/hyperv/presentation';
import {
  effectivePort,
  encryptionTone,
  filterServices,
  formatBytes,
  hvModuleRows,
  hvModuleTone,
  isFailureStatus,
  serverActions,
  serviceStateTone,
  usedPercent,
  volumeMountLabel,
  volumesById,
} from '@/lib/physical/presentation';
import {
  DateTimeText,
  DefinitionList,
  Notice,
  QueryState,
  Section,
  Table,
  ToneBadge,
  TriState,
  Val,
  dangerButtonClass,
  inputClass,
  secondaryButtonClass,
  tdClass,
} from '@/components/hyperv/common';
import { credentialKeys } from '@/components/hyperv/CredentialsPanel';
import { RunStatusBadge } from '@/components/hyperv/status';
import { FindingsSection } from './FindingsSection';
import { HostKeyPanel } from './HostKeyPanel';
import { BootModeText, VirtualFlag } from './ServersPanel';
import { ServerFormDialog } from './ServerFormDialog';
import { ServerApiError, ServerOperationButtons, ServerOperationResults, useServerOperations } from './server-operations';
import { GapReasonLabel, PhysicalErrorExplanation, PhysicalRunWarnings, PhysicalStatusBadge, ServerLastError } from './status';

export function ServerDetail({ serverId, highlightRunId }: { serverId: string; highlightRunId?: string | null }) {
  const t = useTranslations('physical.detail');
  const locale = useLocale();
  const query = useQuery({ queryKey: physicalKeys.server(serverId), queryFn: () => getServer(serverId) });
  return (
    <div className="space-y-6">
      <Link href={`/${locale}/migration-center/servers`} className="inline-flex items-center gap-1 text-sm text-brand-600 hover:underline dark:text-brand-400">
        <ArrowLeft className="h-4 w-4" aria-hidden /> {t('back')}
      </Link>
      <QueryState query={query}>
        {(server) => <ServerDetailBody server={server} highlightRunId={highlightRunId} />}
      </QueryState>
    </div>
  );
}

function ServerDetailBody({ server, highlightRunId }: { server: PhysicalServerDetail; highlightRunId?: string | null }) {
  const t = useTranslations('physical');
  const th = useTranslations('hyperv');
  const locale = useLocale();
  const router = useRouter();
  const qc = useQueryClient();
  const perms = usePermissions();
  const actions = serverActions(perms.roles, server);
  const ops = useServerOperations(server.migrationProjectId);
  const [editOpen, setEditOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const credentialsQuery = useQuery({
    queryKey: credentialKeys.list(server.migrationProjectId),
    queryFn: () => listCredentials(server.migrationProjectId),
    enabled: perms.can('listCredentials') && !!server.credentialId,
  });
  const credential = credentialsQuery.data?.find((c) => c.id === server.credentialId);

  const deleteMutation = useMutation({
    mutationFn: () => deleteServer(server.id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: physicalKeys.servers(server.migrationProjectId) });
      router.push(`/${locale}/migration-center/servers`);
    },
  });

  const inv = server.inventory;
  const isWindows = server.osFamily === 'windows';

  return (
    <>
      <Section
        title={
          <span className="flex flex-wrap items-center gap-3">
            <span className="text-lg">{server.address}</span>
            <PhysicalStatusBadge status={server.connectionStatus} />
            <span className="text-xs font-normal text-gray-500">
              {server.osFamily ? t(`osFamily.${server.osFamily}`) : t('list.familyMissing')}
            </span>
          </span>
        }
        actions={
          <div className="flex flex-wrap gap-1.5">
            <ServerOperationButtons serverId={server.id} ops={ops} canTest={actions.test} canDiscover={actions.discover} />
            {actions.edit && (
              <button type="button" className={secondaryButtonClass} onClick={() => setEditOpen(true)}>
                <Pencil className="h-3.5 w-3.5" aria-hidden /> {th('hosts.edit')}
              </button>
            )}
            {actions.delete && (
              <button type="button" className={dangerButtonClass} onClick={() => { deleteMutation.reset(); setConfirmDelete(true); }} disabled={deleteMutation.isPending}>
                <Trash2 className="h-3.5 w-3.5" aria-hidden /> {th('hosts.delete')}
              </button>
            )}
          </div>
        }
      >
        <div className="space-y-4">
          {deleteMutation.isError && <ServerApiError op="delete" error={deleteMutation.error} title={t('list.deleteFailed')} />}
          <ServerOperationResults serverId={server.id} ops={ops} />
          {isFailureStatus(server.connectionStatus) && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 dark:border-red-900 dark:bg-red-950/40">
              <ServerLastError server={server} />
              {inv && <p className="mt-2 text-xs text-red-800 dark:text-red-300">{t('detail.staleInventory')}</p>}
            </div>
          )}
          {!server.osFamily && <Notice tone="warning">{t('detail.familyMissingHint')}</Notice>}
          <DefinitionList
            items={[
              { label: th('detail.port'), value: <>{effectivePort(server) ?? <Val value={null} />}{server.port === null && <span className="ml-1 text-xs text-gray-500">({t('detail.defaultPort')})</span>}</> },
              ...(isWindows
                ? [
                  { label: th('detail.scheme'), value: server.winrmScheme.toUpperCase() },
                  { label: th('detail.verifyCert'), value: server.winrmScheme === 'https' ? <TriState value={server.verifyCert} /> : th('common.notApplicable') },
                ]
                : server.osFamily === 'linux'
                  ? [{ label: t('form.useSudo'), value: <TriState value={server.useSudo} /> }]
                  : []),
              {
                label: th('detail.credential'),
                value: !server.credentialId ? th('hosts.noCredential')
                  : credential ? `${credential.name} (${credential.domain ? `${credential.domain}\\` : ''}${credential.username})`
                    : <span className="font-mono text-xs">{server.credentialId}</span>,
              },
              { label: th('hosts.lastAttempt'), value: <DateTimeText value={server.lastAttemptAt} fallback={th('common.never')} /> },
              { label: th('hosts.lastSuccess'), value: <DateTimeText value={server.lastSuccessAt} fallback={th('common.never')} /> },
              { label: th('detail.discoveredAt'), value: <DateTimeText value={server.discoveredAt} fallback={th('common.never')} /> },
            ]}
          />
          {isWindows && server.winrmScheme === 'http' && <Notice tone="warning">{th('form.httpWarning')}</Notice>}
          {isWindows && server.winrmScheme === 'https' && !server.verifyCert && <Notice tone="warning">{th('form.verifyCertOffWarning')}</Notice>}
        </div>
      </Section>

      <HostKeyPanel server={server} canReset={actions.resetHostKey} />

      <FindingsSection server={server} />

      {!inv ? (
        <Section title={t('detail.inventory')}>
          <Notice tone="info">{t('detail.notDiscoveredYet')}</Notice>
        </Section>
      ) : (
        <InventorySections inv={inv} />
      )}

      <RunHistorySection serverId={server.id} highlightRunId={highlightRunId} />

      {actions.edit && <ServerFormDialog open={editOpen} onClose={() => setEditOpen(false)} projectId={server.migrationProjectId} server={server} />}
      <ConfirmDialog
        open={confirmDelete}
        title={t('list.deleteTitle')}
        description={t('list.deleteDescription', { address: server.address })}
        confirmLabel={th('hosts.deleteConfirm')}
        variant="danger"
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => { setConfirmDelete(false); deleteMutation.mutate(); }}
      />
    </>
  );
}

// ─── Inventory ───────────────────────────────────────────────────────────────

function Empty({ children }: { children: ReactNode }) {
  return <p className="text-sm text-gray-500 dark:text-gray-400">{children}</p>;
}

function Flags({ items }: { items: { on: boolean | null; label: string; tone?: 'danger' | 'warning' | 'info' | 'neutral' }[] }) {
  const shown = items.filter((i) => i.on === true);
  if (shown.length === 0) return null;
  return (
    <span className="inline-flex flex-wrap gap-1">
      {shown.map((i) => <ToneBadge key={i.label} tone={i.tone ?? 'info'}>{i.label}</ToneBadge>)}
    </span>
  );
}

function InventorySections({ inv }: { inv: PhysicalDiscoveryResultV1 }) {
  const t = useTranslations('physical');
  const locale = useLocale();
  const bytes = (v: number | null | undefined) => formatBytes(v, locale);
  const n = (v: number | null | undefined) => formatNumber(v, locale, 0);
  const isLinux = inv.os.family === 'linux';
  const volumes = volumesById(inv.volumes);

  return (
    <>
      <Section title={t('detail.overview')}>
        <div className="space-y-5">
          <div>
            <h3 className="mb-2 text-xs font-semibold uppercase text-gray-500">{t('detail.os')}</h3>
            <DefinitionList
              items={[
                { label: t('detail.osName'), value: <Val value={inv.os.name} /> },
                { label: t('detail.osVersion'), value: <Val value={inv.os.version} /> },
                ...(isLinux
                  ? [{ label: t('detail.distribution'), value: <Val value={inv.os.distributionId} /> }]
                  : [{ label: t('detail.osBuild'), value: <Val value={inv.os.build} /> }]),
                { label: t('detail.kernel'), value: <Val value={inv.os.kernelVersion} /> },
                { label: t('detail.hostname'), value: <Val value={inv.os.hostname} /> },
                { label: t('detail.fqdn'), value: <Val value={inv.os.fqdn} /> },
                { label: t('detail.domain'), value: <Val value={inv.os.domain} /> },
                { label: t('detail.domainJoined'), value: <TriState value={inv.os.domainJoined} /> },
                { label: t('detail.lastBoot'), value: <DateTimeText value={inv.os.lastBootAt} /> },
                { label: t('detail.installedAt'), value: <DateTimeText value={inv.os.installedAt} /> },
              ]}
            />
          </div>
          <div>
            <h3 className="mb-2 text-xs font-semibold uppercase text-gray-500">{t('detail.hardware')}</h3>
            <DefinitionList
              items={[
                { label: t('detail.manufacturer'), value: <Val value={inv.hardware.manufacturer} /> },
                { label: t('detail.model'), value: <Val value={inv.hardware.model} /> },
                { label: t('detail.serial'), value: <Val value={inv.hardware.serialNumber} /> },
                { label: t('list.virtual'), value: <VirtualFlag isVirtual={inv.hardware.isVirtual} platform={inv.hardware.virtualPlatform} /> },
                { label: t('detail.cpuModel'), value: <Val value={inv.hardware.cpuModel} /> },
                {
                  label: t('detail.cpuTopology'),
                  value: t('detail.cpuTopologyValue', {
                    sockets: n(inv.hardware.cpuSockets) ?? '?',
                    cores: n(inv.hardware.cpuCores) ?? '?',
                    logical: n(inv.hardware.cpuLogicalProcessors) ?? '?',
                  }),
                },
                { label: t('detail.memory'), value: <Val value={bytes(inv.hardware.memoryBytes)} /> },
                { label: t('detail.architecture'), value: <Val value={inv.hardware.architecture} /> },
              ]}
            />
            {inv.hardware.isVirtual === true && <div className="mt-3"><Notice tone="warning">{t('detail.virtualHint')}</Notice></div>}
          </div>
          <div>
            <h3 className="mb-2 text-xs font-semibold uppercase text-gray-500">{t('detail.firmware')}</h3>
            <DefinitionList
              items={[
                { label: t('list.bootMode'), value: <BootModeText mode={inv.firmware.bootMode} /> },
                {
                  label: t('detail.secureBoot'),
                  value: inv.firmware.bootMode === 'bios' && inv.firmware.secureBootEnabled === false
                    ? t('detail.notApplicableBios')
                    : <TriState value={inv.firmware.secureBootEnabled} />,
                },
                { label: t('detail.tpm'), value: <TriState value={inv.firmware.tpmPresent} /> },
                { label: t('detail.tpmVersion'), value: <Val value={inv.firmware.tpmVersion} fallback={inv.firmware.tpmPresent === false ? '—' : undefined} /> },
              ]}
            />
          </div>
          <div>
            <h3 className="mb-2 text-xs font-semibold uppercase text-gray-500">{t('detail.collection')}</h3>
            <DefinitionList
              items={[
                { label: t('detail.collectedAs'), value: <Val value={inv.collectedAs.user} /> },
                { label: t('detail.elevated'), value: <TriState value={inv.collectedAs.elevated} /> },
                { label: t('detail.scriptVersion'), value: <span className="font-mono text-xs">{inv.scriptVersion}</span> },
              ]}
            />
            {inv.collectedAs.elevated === false && <div className="mt-3"><Notice tone="warning">{t('detail.notElevatedHint')}</Notice></div>}
          </div>
        </div>
      </Section>

      <Section title={t('detail.utilisation')}>
        {!inv.utilisation ? <Empty>{t('detail.utilisationNone')}</Empty> : (
          <DefinitionList
            items={[
              { label: t('detail.sampledAt'), value: <DateTimeText value={inv.utilisation.sampledAt} /> },
              { label: t('detail.cpuLoad'), value: <Val value={inv.utilisation.cpuLoadPercent === null ? null : `${formatNumber(inv.utilisation.cpuLoadPercent, locale, 1)} %`} /> },
              {
                label: t('detail.memoryUsed'),
                value: <Val value={bytes(inv.utilisation.memoryUsedBytes) && (inv.hardware.memoryBytes
                  ? t('detail.ofTotal', { used: bytes(inv.utilisation.memoryUsedBytes) as string, total: bytes(inv.hardware.memoryBytes) as string })
                  : bytes(inv.utilisation.memoryUsedBytes))} />,
              },
            ]}
          />
        )}
        <p className="mt-2 text-xs text-gray-500">{t('detail.utilisationNote')}</p>
      </Section>

      <Section title={t('detail.disks')}>
        {inv.disks.length === 0 ? <Empty>{t('detail.disksNone')}</Empty> : (
          <div className="space-y-4">
            {inv.disks.map((d) => <DiskCard key={d.key} disk={d} volumes={volumes} />)}
          </div>
        )}
      </Section>

      <Section title={t('detail.volumes')}>
        {inv.volumes.length === 0 ? <Empty>{t('detail.volumesNone')}</Empty> : (
          <Table head={[t('detail.mount'), t('detail.volumeKind'), t('detail.label'), t('detail.fileSystem'), t('detail.size'), t('detail.free'), t('detail.used'), t('detail.encryption'), t('detail.onDisks')]}>
            {inv.volumes.map((v) => {
              const pct = usedPercent(v.sizeBytes, v.freeBytes);
              return (
                <tr key={v.id}>
                  <td className={tdClass}>
                    <Val value={volumeMountLabel(v)} fallback={t('detail.notMounted')} />
                    <div className="break-all font-mono text-[11px] text-gray-500">{v.id}</div>
                  </td>
                  <td className={tdClass}>{t(`volumeKind.${v.kind}`)}</td>
                  <td className={tdClass}><Val value={v.label} fallback="—" /></td>
                  <td className={tdClass}><Val value={v.fileSystem} /></td>
                  <td className={tdClass}><Val value={bytes(v.sizeBytes)} /></td>
                  <td className={tdClass}><Val value={bytes(v.freeBytes)} /></td>
                  <td className={tdClass}>{pct === null ? <Val value={null} /> : <UsageBar pct={pct} />}</td>
                  <td className={tdClass}><ToneBadge tone={encryptionTone(v.encryption)}>{t(`encryption.${v.encryption}`)}</ToneBadge></td>
                  <td className={`${tdClass} break-all font-mono text-xs`}>{v.diskKeys.length > 0 ? v.diskKeys.join(', ') : '—'}</td>
                </tr>
              );
            })}
          </Table>
        )}
        {inv.volumes.some((v) => v.encryption === 'bitlocker' || v.encryption === 'luks') && (
          <div className="mt-3"><Notice tone="warning">{t('detail.encryptionNote')}</Notice></div>
        )}
      </Section>

      {(isLinux || inv.softwareRaid.length > 0) && (
        <Section title={t('detail.lvmRaid')}>
          <div className="space-y-4">
            {isLinux && (
              inv.lvm === null ? <Empty>{t('detail.lvmNotCollected')}</Empty>
                : inv.lvm.volumeGroups.length === 0 && inv.lvm.logicalVolumes.length === 0 ? <Empty>{t('detail.lvmNone')}</Empty>
                  : (
                    <>
                      <Table head={[t('detail.volumeGroup'), t('detail.size'), t('detail.free'), t('detail.physicalVolumes')]}>
                        {inv.lvm.volumeGroups.map((vg) => (
                          <tr key={vg.name}>
                            <td className={`${tdClass} font-medium`}>{vg.name}</td>
                            <td className={tdClass}><Val value={bytes(vg.sizeBytes)} /></td>
                            <td className={tdClass}><Val value={bytes(vg.freeBytes)} /></td>
                            <td className={`${tdClass} font-mono text-xs`}>{vg.physicalVolumes.join(', ') || '—'}</td>
                          </tr>
                        ))}
                      </Table>
                      <Table head={[t('detail.logicalVolume'), t('detail.volumeGroup'), t('detail.size'), t('detail.devicePath')]}>
                        {inv.lvm.logicalVolumes.map((lv) => (
                          <tr key={`${lv.volumeGroup}/${lv.name}`}>
                            <td className={`${tdClass} font-medium`}>{lv.name}</td>
                            <td className={tdClass}>{lv.volumeGroup}</td>
                            <td className={tdClass}><Val value={bytes(lv.sizeBytes)} /></td>
                            <td className={`${tdClass} font-mono text-xs`}><Val value={lv.devicePath} /></td>
                          </tr>
                        ))}
                      </Table>
                    </>
                  )
            )}
            {inv.softwareRaid.length === 0 ? <Empty>{t('detail.raidNone')}</Empty> : (
              <Table head={[t('detail.raidName'), t('detail.raidLevel'), t('detail.raidState'), t('detail.raidMembers')]}>
                {inv.softwareRaid.map((r) => (
                  <tr key={r.name}>
                    <td className={`${tdClass} font-mono text-xs`}>{r.name}</td>
                    <td className={tdClass}><Val value={r.level} /></td>
                    <td className={tdClass}><Val value={r.state} /></td>
                    <td className={`${tdClass} font-mono text-xs`}>{r.memberDevices.join(', ') || '—'}</td>
                  </tr>
                ))}
              </Table>
            )}
          </div>
        </Section>
      )}

      <Section title={t('detail.controllers')}>
        {inv.storageControllers.length === 0 ? <Empty>{t('detail.controllersNone')}</Empty> : (
          <Table head={[t('detail.controllerName'), t('detail.controllerType'), t('detail.driver')]}>
            {inv.storageControllers.map((c, i) => (
              <tr key={`${c.name}-${i}`}>
                <td className={tdClass}>{c.name}</td>
                <td className={tdClass}><Val value={c.type} /></td>
                <td className={`${tdClass} font-mono text-xs`}><Val value={c.driver} /></td>
              </tr>
            ))}
          </Table>
        )}
      </Section>

      <Section title={t('detail.nics')}>
        {inv.nics.length === 0 ? <Empty>{t('detail.nicsNone')}</Empty> : (
          <Table head={[t('detail.nicName'), t('detail.mac'), t('detail.ips'), t('detail.gateways'), t('detail.dns'), t('detail.dhcp'), t('detail.speed'), t('detail.connected'), t('detail.vlan'), t('detail.driver')]}>
            {inv.nics.map((nic) => (
              <tr key={nic.name}>
                <td className={tdClass}>
                  <span className="font-medium">{nic.name}</span>
                  {nic.description && <div className="text-xs text-gray-500">{nic.description}</div>}
                </td>
                <td className={`${tdClass} font-mono text-xs`}><Val value={nic.macAddress} /></td>
                <td className={`${tdClass} font-mono text-xs`}>
                  {nic.ipAddresses.length === 0 ? '—' : nic.ipAddresses.map((ip) => (
                    <div key={ip.address}>{ip.address}{ip.prefixLength !== null ? `/${ip.prefixLength}` : ''}</div>
                  ))}
                </td>
                <td className={`${tdClass} font-mono text-xs`}>{nic.gateways.join(', ') || '—'}</td>
                <td className={`${tdClass} font-mono text-xs`}>{nic.dnsServers.join(', ') || '—'}</td>
                <td className={tdClass}><TriState value={nic.dhcpEnabled} /></td>
                <td className={tdClass}><Val value={nic.speedMbps === null ? null : `${formatNumber(nic.speedMbps, locale, 0)} Mbit/s`} /></td>
                <td className={tdClass}><TriState value={nic.connected} /></td>
                <td className={tdClass}><Val value={nic.vlanId} fallback="—" /></td>
                <td className={`${tdClass} font-mono text-xs`}><Val value={nic.driver} /></td>
              </tr>
            ))}
          </Table>
        )}
      </Section>

      <ServicesSection services={inv.services} />

      {isLinux ? (
        <Section title={t('detail.hvModules')}>
          {!inv.hypervGuestSupport && <div className="mb-3"><Notice tone="warning">{t('detail.hvModulesNotCollected')}</Notice></div>}
          <Table head={[t('detail.module'), t('detail.moduleRequired'), t('detail.moduleState')]}>
            {hvModuleRows(inv.hypervGuestSupport).map((row) => (
              <tr key={row.name}>
                <td className={`${tdClass} font-mono text-xs`}>{row.name}</td>
                <td className={tdClass}>{row.required ? t('detail.required') : t('detail.optional')}</td>
                <td className={tdClass}><ToneBadge tone={hvModuleTone(row)}>{t(`moduleState.${row.state}`)}</ToneBadge></td>
              </tr>
            ))}
          </Table>
          <p className="mt-2 text-xs text-gray-500">{t('detail.hvModulesNote')}</p>
        </Section>
      ) : (
        <Section title={t('detail.features')}>
          {inv.installedFeatures === null ? <Empty>{t('detail.featuresNotCollected')}</Empty>
            : inv.installedFeatures.length === 0 ? <Empty>{t('detail.featuresNone')}</Empty>
              : (
                <ul className="flex flex-wrap gap-1.5">
                  {inv.installedFeatures.slice().sort().map((f) => (
                    <li key={f} className="rounded bg-gray-100 px-2 py-0.5 font-mono text-xs text-gray-700 dark:bg-gray-800 dark:text-gray-300">{f}</li>
                  ))}
                </ul>
              )}
        </Section>
      )}

      <Section title={t('detail.collectionWarnings')}>
        {inv.warnings.length === 0 ? <Empty>{t('detail.collectionWarningsNone')}</Empty> : (
          <>
            <p className="mb-3 text-xs text-gray-500">{t('detail.collectionWarningsHint')}</p>
            <Table head={[t('detail.section'), t('detail.ref'), t('detail.reason'), t('detail.message')]}>
              {inv.warnings.map((w, i) => (
                <tr key={i}>
                  <td className={tdClass}>{w.section}</td>
                  <td className={`${tdClass} break-all font-mono text-xs`}><Val value={w.ref} fallback="—" /></td>
                  <td className={tdClass}><GapReasonLabel reason={w.reason} /></td>
                  <td className={`${tdClass} break-words`}>{w.message}</td>
                </tr>
              ))}
            </Table>
          </>
        )}
      </Section>
    </>
  );
}

function UsageBar({ pct }: { pct: number }) {
  return (
    <div className="flex items-center gap-2">
      <div className="h-2 w-20 rounded bg-gray-200 dark:bg-gray-700" aria-hidden>
        <div className={clsx('h-2 rounded', pct > 90 ? 'bg-red-500' : pct > 75 ? 'bg-amber-500' : 'bg-brand-600')} style={{ width: `${pct}%` }} />
      </div>
      <span className="text-xs">{pct}%</span>
    </div>
  );
}

function DiskCard({ disk, volumes }: { disk: PhysicalDiskV1; volumes: ReturnType<typeof volumesById> }) {
  const t = useTranslations('physical');
  const locale = useLocale();
  const bytes = (v: number | null | undefined) => formatBytes(v, locale);
  return (
    <div className={clsx('rounded-lg border p-3', disk.isDynamic || disk.isRemote ? 'border-red-300 dark:border-red-800' : 'border-gray-200 dark:border-gray-800')}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-gray-900 dark:text-gray-100">
          {disk.number !== null ? t('detail.diskNumber', { number: disk.number }) : <Val value={disk.devicePath} />}
        </span>
        <span className="text-sm text-gray-600 dark:text-gray-400"><Val value={bytes(disk.sizeBytes)} /></span>
        <ToneBadge tone="neutral">{t(`partitionStyle.${disk.partitionStyle}`)}</ToneBadge>
        <Flags
          items={[
            { on: disk.isBoot, label: t('detail.boot') },
            { on: disk.isSystem, label: t('detail.system') },
            { on: disk.isDynamic, label: t('detail.dynamic'), tone: 'danger' },
            { on: disk.isRemote, label: t('detail.remote'), tone: 'danger' },
          ]}
        />
      </div>
      <dl className="mt-2 grid grid-cols-1 gap-x-6 gap-y-1 text-xs sm:grid-cols-2 lg:grid-cols-3">
        <div><dt className="inline text-gray-500">{t('detail.model')}: </dt><dd className="inline"><Val value={disk.model} /></dd></div>
        <div><dt className="inline text-gray-500">{t('detail.serial')}: </dt><dd className="inline"><Val value={disk.serialNumber} /></dd></div>
        <div><dt className="inline text-gray-500">{t('detail.bus')}: </dt><dd className="inline"><Val value={disk.busType} /></dd></div>
        <div><dt className="inline text-gray-500">{t('detail.devicePath')}: </dt><dd className="inline break-all font-mono"><Val value={disk.devicePath} /></dd></div>
        <div><dt className="inline text-gray-500">{t('detail.dynamic')}: </dt><dd className="inline"><TriState value={disk.isDynamic} /></dd></div>
        <div><dt className="inline text-gray-500">{t('detail.remote')}: </dt><dd className="inline"><TriState value={disk.isRemote} /></dd></div>
        <div className="sm:col-span-2 lg:col-span-3"><dt className="inline text-gray-500">{t('detail.diskKey')}: </dt><dd className="inline break-all font-mono">{disk.key}</dd></div>
      </dl>
      <div className="mt-3">
        {disk.partitions.length === 0 ? <Empty>{t('detail.partitionsNone')}</Empty> : (
          <Table head={[t('detail.partition'), t('detail.offset'), t('detail.size'), t('detail.partType'), t('detail.flags'), t('detail.volume'), t('detail.fileSystem'), t('detail.encryption')]}>
            {disk.partitions.map((p, i) => {
              const v = p.volumeId ? volumes.get(p.volumeId) : undefined;
              return (
                <tr key={`${p.number ?? 'x'}-${i}`}>
                  <td className={tdClass}><Val value={p.number} /></td>
                  <td className={tdClass}><Val value={bytes(p.offsetBytes)} /></td>
                  <td className={tdClass}><Val value={bytes(p.sizeBytes)} /></td>
                  <td className={`${tdClass} break-all font-mono text-xs`}><Val value={p.type} /></td>
                  <td className={tdClass}>
                    <Flags items={[{ on: p.isBoot, label: t('detail.boot') }, { on: p.isSystem, label: t('detail.system') }, { on: p.isEsp, label: t('detail.esp') }]} />
                  </td>
                  <td className={tdClass}>
                    {v ? <Val value={volumeMountLabel(v)} fallback={t('detail.notMounted')} /> : p.volumeId ? <span className="break-all font-mono text-xs">{p.volumeId}</span> : '—'}
                  </td>
                  <td className={tdClass}>{v ? <Val value={v.fileSystem} /> : '—'}</td>
                  <td className={tdClass}>{v ? <ToneBadge tone={encryptionTone(v.encryption)}>{t(`encryption.${v.encryption}`)}</ToneBadge> : '—'}</td>
                </tr>
              );
            })}
          </Table>
        )}
      </div>
    </div>
  );
}

function ServicesSection({ services }: { services: PhysicalDiscoveryResultV1['services'] }) {
  const t = useTranslations('physical.detail');
  const [q, setQ] = useState('');
  const shown = useMemo(() => filterServices(services, q), [services, q]);
  return (
    <Section
      title={t('services')}
      actions={
        <input
          type="search"
          aria-label={t('servicesSearch')}
          placeholder={t('servicesSearch')}
          className={`${inputClass} max-w-xs`}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      }
    >
      {services.length === 0 ? <Empty>{t('servicesNone')}</Empty> : (
        <>
          <p className="mb-2 text-xs text-gray-500">{t('servicesCount', { shown: shown.length, total: services.length })}</p>
          <div className="max-h-[28rem] overflow-y-auto">
            <Table head={[t('serviceName'), t('serviceDisplayName'), t('serviceState'), t('serviceStartMode'), t('serviceAccount')]}>
              {shown.map((s) => (
                <tr key={s.name}>
                  <td className={`${tdClass} font-mono text-xs`}>{s.name}</td>
                  <td className={tdClass}><Val value={s.displayName} fallback="—" /></td>
                  <td className={tdClass}>{s.state ? <ToneBadge tone={serviceStateTone(s.state)}>{s.state}</ToneBadge> : <Val value={null} />}</td>
                  <td className={tdClass}><Val value={s.startMode} /></td>
                  <td className={`${tdClass} text-xs`}><Val value={s.account} /></td>
                </tr>
              ))}
            </Table>
          </div>
        </>
      )}
    </Section>
  );
}

// ─── Runs ────────────────────────────────────────────────────────────────────

function RunHistorySection({ serverId, highlightRunId }: { serverId: string; highlightRunId?: string | null }) {
  const t = useTranslations('hyperv');
  const tp = useTranslations('physical.run');
  const query = useQuery({ queryKey: physicalKeys.serverRuns(serverId), queryFn: () => listServerRuns(serverId) });
  return (
    <Section title={t('run.history')}>
      <QueryState query={query} isEmpty={(d) => d.length === 0} emptyMessage={t('run.historyEmpty')}>
        {(runs) => (
          <Table head={[t('run.status'), t('run.trigger'), t('run.queuedAt'), t('run.finishedAt'), tp('diskCount'), tp('findingsCount'), tp('blockerCount'), t('run.error'), t('run.warnings'), t('run.actor')]}>
            {runs.map((r) => {
              const highlighted = r.id === highlightRunId;
              return (
                <tr key={r.id} id={`run-${r.id}`} className={clsx(highlighted && 'bg-brand-50 dark:bg-brand-900/20')}>
                  <td className={tdClass}>
                    <RunStatusBadge status={r.status} />
                    {highlighted && <div className="mt-1 text-xs font-medium text-brand-700 dark:text-brand-300">{t('run.highlighted')}</div>}
                  </td>
                  <td className={tdClass}>{['manual', 'scheduled', 'test-connection'].includes(r.trigger) ? t(`runTrigger.${r.trigger}`) : r.trigger}</td>
                  <td className={tdClass}><DateTimeText value={r.queuedAt} /></td>
                  <td className={tdClass}><DateTimeText value={r.finishedAt} fallback="—" /></td>
                  <td className={tdClass}><Val value={r.diskCount} fallback="—" /></td>
                  <td className={tdClass}><Val value={r.findingsCount} fallback="—" /></td>
                  <td className={tdClass}><Val value={r.blockerCount} fallback="—" /></td>
                  <td className={`${tdClass} max-w-xs`}>
                    {r.errorType || r.errorMessage ? <PhysicalErrorExplanation errorType={r.errorType} message={r.errorMessage} compact /> : '—'}
                  </td>
                  <td className={`${tdClass} max-w-xs`}><PhysicalRunWarnings warnings={r.warnings} /></td>
                  <td className={`${tdClass} text-xs`}><Val value={r.actorId} fallback="—" /></td>
                </tr>
              );
            })}
          </Table>
        )}
      </QueryState>
    </Section>
  );
}
