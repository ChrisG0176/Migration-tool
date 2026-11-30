'use client';

import { Fragment, useState } from 'react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import {
  deleteServer,
  listServers,
  physicalKeys,
  type OsFamilyFilter,
  type PhysicalServerSummary,
} from '@/lib/api/physical';
import { usePermissions } from '@/lib/auth/use-permissions';
import { serverActions } from '@/lib/physical/presentation';
import {
  DateTimeText,
  Notice,
  QueryState,
  Section,
  Table,
  ToneBadge,
  Val,
  dangerButtonClass,
  inputClass,
  primaryButtonClass,
  secondaryButtonClass,
  tdClass,
} from '@/components/hyperv/common';
import { ServerFormDialog } from './ServerFormDialog';
import { ServerApiError, ServerOperationButtons, ServerOperationResults, useServerOperations } from './server-operations';
import { PhysicalStatusBadge, ServerLastError } from './status';

export function serverDetailHref(locale: string, serverId: string, runId?: string | null) {
  const qs = new URLSearchParams({ id: serverId });
  if (runId) qs.set('run', runId);
  return `/${locale}/migration-center/servers/detail?${qs.toString()}`;
}

/** Blocker / warning counts; "—" before the first discovery (no invented zeros). */
export function FindingCountBadges({ server }: { server: PhysicalServerSummary }) {
  const t = useTranslations('physical.list');
  if (!server.discoveredAt) return <span className="text-gray-400">—</span>;
  const blockers = server.findingCounts?.blocker ?? server.blockerCount;
  const warnings = server.findingCounts?.warning;
  return (
    <div className="flex flex-wrap gap-1">
      <ToneBadge tone={blockers > 0 ? 'danger' : 'neutral'}>{t('blockers', { count: blockers })}</ToneBadge>
      {typeof warnings === 'number' && (
        <ToneBadge tone={warnings > 0 ? 'warning' : 'neutral'}>{t('warnings', { count: warnings })}</ToneBadge>
      )}
    </div>
  );
}

export function VirtualFlag({ isVirtual, platform }: { isVirtual: boolean | null; platform: string | null }) {
  const t = useTranslations('physical.list');
  if (isVirtual === true) return <ToneBadge tone="warning">{platform ? t('virtualOn', { name: platform }) : t('virtual')}</ToneBadge>;
  if (isVirtual === false) return <>{t('physical')}</>;
  return <Val value={null} />;
}

export function BootModeText({ mode, secureBoot }: { mode: string | null; secureBoot?: boolean | null }) {
  const t = useTranslations('physical');
  if (!mode || mode === 'unknown') return <Val value={null} />;
  return (
    <>
      {t(`bootMode.${mode === 'uefi' ? 'uefi' : 'bios'}`)}
      {mode === 'uefi' && secureBoot === true && <span className="ml-1 text-xs text-gray-500">· {t('detail.secureBootOn')}</span>}
    </>
  );
}

export function ServersPanel({ projectId }: { projectId: string }) {
  const t = useTranslations('physical');
  const th = useTranslations('hyperv');
  const locale = useLocale();
  const qc = useQueryClient();
  const perms = usePermissions();
  const ops = useServerOperations(projectId);
  const [family, setFamily] = useState<OsFamilyFilter>('all');
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<PhysicalServerSummary | null>(null);
  const [toDelete, setToDelete] = useState<PhysicalServerSummary | null>(null);
  const canRegister = serverActions(perms.roles).register;

  const listQuery = { migrationProjectId: projectId, osFamily: family };
  const query = useQuery({
    queryKey: physicalKeys.serverList(listQuery),
    queryFn: () => listServers(listQuery),
  });

  const deleteMutation = useMutation({
    mutationFn: (serverId: string) => deleteServer(serverId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: physicalKeys.servers(projectId) });
      void qc.invalidateQueries({ queryKey: ['credentials'] });
    },
  });

  const head = [t('list.server'), t('list.os'), t('list.connection'), t('list.bootMode'), t('list.virtual'), t('list.findings'), t('list.lastDiscovery'), t('list.lastError'), th('hosts.actions')];

  return (
    <Section
      title={t('list.title')}
      actions={
        canRegister ? (
          <button type="button" className={primaryButtonClass} onClick={() => { setEditing(null); setFormOpen(true); }}>
            <Plus className="h-4 w-4" aria-hidden /> {t('list.register')}
          </button>
        ) : undefined
      }
    >
      <p className="mb-3 text-xs text-gray-500 dark:text-gray-400">{t('list.subtitle')}</p>
      {!perms.isLoading && !canRegister && <div className="mb-3"><Notice tone="info">{t('list.readOnly')}</Notice></div>}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <label htmlFor="ps-family-filter" className="text-sm text-gray-700 dark:text-gray-300">{t('form.osFamily')}</label>
        <select id="ps-family-filter" className={`${inputClass} max-w-[12rem]`} value={family} onChange={(e) => setFamily(e.target.value as OsFamilyFilter)}>
          <option value="all">{t('list.allFamilies')}</option>
          <option value="windows">{t('osFamily.windows')}</option>
          <option value="linux">{t('osFamily.linux')}</option>
        </select>
      </div>
      {deleteMutation.isError && (
        <div className="mb-3"><ServerApiError op="delete" error={deleteMutation.error} title={t('list.deleteFailed')} /></div>
      )}

      <QueryState query={query} isEmpty={(d) => d.length === 0} emptyMessage={family === 'all' ? t('list.empty') : t('list.emptyFiltered')}>
        {(servers) => (
          <Table head={head}>
            {servers.map((s) => {
              const actions = serverActions(perms.roles, s);
              return (
                <Fragment key={s.id}>
                  <tr>
                    <td className={tdClass}>
                      <Link href={serverDetailHref(locale, s.id)} className="font-medium text-brand-600 hover:underline dark:text-brand-400">
                        {s.address}
                      </Link>
                      <div className="text-xs text-gray-500">
                        {s.discoveredAt ? <Val value={s.fqdn ?? s.hostname} /> : <span className="italic">{t('list.notDiscovered')}</span>}
                      </div>
                      {!s.credentialId && <div className="text-xs text-amber-700 dark:text-amber-300">{th('hosts.noCredential')}</div>}
                    </td>
                    <td className={tdClass}>
                      {s.osFamily ? t(`osFamily.${s.osFamily}`) : <span className="text-amber-700 dark:text-amber-300">{t('list.familyMissing')}</span>}
                      <div className="text-xs text-gray-500"><Val value={s.osName} fallback="—" /></div>
                    </td>
                    <td className={tdClass}>
                      <PhysicalStatusBadge status={s.connectionStatus} />
                      {s.lastAttemptAt && <div className="mt-1 text-xs text-gray-500">{th('hosts.lastAttempt')}: <DateTimeText value={s.lastAttemptAt} /></div>}
                    </td>
                    <td className={tdClass}>{s.discoveredAt ? <BootModeText mode={s.bootMode} secureBoot={s.secureBootEnabled} /> : '—'}</td>
                    <td className={tdClass}>{s.discoveredAt ? <VirtualFlag isVirtual={s.isVirtual} platform={s.virtualPlatform} /> : '—'}</td>
                    <td className={tdClass}><FindingCountBadges server={s} /></td>
                    <td className={tdClass}><DateTimeText value={s.discoveredAt} fallback={th('common.never')} /></td>
                    <td className={`${tdClass} max-w-xs`}><ServerLastError server={s} compact /></td>
                    <td className={tdClass}>
                      <div className="flex flex-wrap gap-1.5">
                        <ServerOperationButtons serverId={s.id} ops={ops} canTest={actions.test} canDiscover={actions.discover} />
                        {actions.edit && (
                          <button type="button" className={secondaryButtonClass} onClick={() => { setEditing(s); setFormOpen(true); }}>
                            <Pencil className="h-3.5 w-3.5" aria-hidden /> {th('hosts.edit')}
                          </button>
                        )}
                        {actions.delete && (
                          <button type="button" className={dangerButtonClass} disabled={deleteMutation.isPending} onClick={() => { deleteMutation.reset(); setToDelete(s); }}>
                            <Trash2 className="h-3.5 w-3.5" aria-hidden /> {th('hosts.delete')}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                  {ops.hasActivity(s.id) && (
                    <tr>
                      <td colSpan={head.length} className="bg-gray-50/60 px-3 py-3 dark:bg-gray-900/40">
                        <ServerOperationResults serverId={s.id} ops={ops} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </Table>
        )}
      </QueryState>

      {canRegister && (
        <ServerFormDialog open={formOpen} onClose={() => setFormOpen(false)} projectId={projectId} server={editing} />
      )}

      <ConfirmDialog
        open={toDelete !== null}
        title={t('list.deleteTitle')}
        description={toDelete ? t('list.deleteDescription', { address: toDelete.address }) : ''}
        confirmLabel={th('hosts.deleteConfirm')}
        variant="danger"
        onCancel={() => setToDelete(null)}
        onConfirm={() => { if (toDelete) deleteMutation.mutate(toDelete.id); setToDelete(null); }}
      />
    </Section>
  );
}
