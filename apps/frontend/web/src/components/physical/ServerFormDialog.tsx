'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { PhysicalOsFamily } from '@pwt-ms/types';
import { listCredentials } from '@/lib/api/credentials';
import { listMigrationProjects } from '@/lib/api/projects';
import {
  credentialKindsForFamily,
  physicalKeys,
  registerServer,
  updateServer,
  type PhysicalServerSummary,
  type UpdateServerRequest,
  type WinRmScheme,
} from '@/lib/api/physical';
import { usePermissions } from '@/lib/auth/use-permissions';
import { parsePort } from '@/lib/hyperv/presentation';
import { defaultServerPort } from '@/lib/physical/presentation';
import { credentialKeys } from '@/components/hyperv/CredentialsPanel';
import {
  ApiErrorAlert,
  Field,
  Loading,
  Modal,
  Notice,
  inputClass,
  primaryButtonClass,
  secondaryButtonClass,
} from '@/components/hyperv/common';
import { ServerApiError } from './server-operations';

interface FormState {
  projectId: string;
  address: string;
  osFamily: PhysicalOsFamily;
  credentialId: string;
  scheme: WinRmScheme;
  /** Empty = family default (sent as omitted / null). */
  port: string;
  verifyCert: boolean;
  useSudo: boolean;
}

function initialState(projectId: string, server?: PhysicalServerSummary | null): FormState {
  if (server) {
    return {
      projectId: server.migrationProjectId,
      address: server.address,
      osFamily: server.osFamily ?? 'windows',
      credentialId: server.credentialId ?? '',
      scheme: server.winrmScheme,
      port: server.port === null ? '' : String(server.port),
      verifyCert: server.verifyCert,
      useSudo: server.useSudo,
    };
  }
  return { projectId, address: '', osFamily: 'windows', credentialId: '', scheme: 'https', port: '', verifyCert: true, useSudo: false };
}

/** Only the fields that changed, so an edit never re-sends settings it did not touch. */
function changedFields(server: PhysicalServerSummary, form: FormState, port: number | null): UpdateServerRequest {
  const patch: UpdateServerRequest = {};
  if (form.address.trim() !== server.address) patch.address = form.address.trim();
  if (port !== server.port) patch.port = port;
  if (form.credentialId !== (server.credentialId ?? '')) patch.credentialId = form.credentialId;
  if (form.osFamily === 'windows') {
    if (form.scheme !== server.winrmScheme) patch.winrmScheme = form.scheme;
    if (form.verifyCert !== server.verifyCert) patch.verifyCert = form.verifyCert;
  } else if (form.useSudo !== server.useSudo) {
    patch.useSudo = form.useSudo;
  }
  return patch;
}

/** Register (POST servers) or edit (PATCH servers/:id) a physical server. */
export function ServerFormDialog({ open, onClose, projectId, server }: {
  open: boolean;
  onClose: () => void;
  /** Project preselected when registering. */
  projectId: string;
  server?: PhysicalServerSummary | null;
}) {
  const t = useTranslations('physical');
  const th = useTranslations('hyperv');
  const tc = useTranslations('credentials');
  const locale = useLocale();
  const qc = useQueryClient();
  const perms = usePermissions();
  const [form, setForm] = useState<FormState>(() => initialState(projectId, server));
  const [touched, setTouched] = useState(false);
  const editing = !!server;

  useEffect(() => {
    if (open) { setForm(initialState(projectId, server)); setTouched(false); }
  }, [open, projectId, server]);

  const projectsQuery = useQuery({
    queryKey: ['migration-center', 'migration-projects'],
    queryFn: listMigrationProjects,
    enabled: open && !editing,
  });

  const credentialsQuery = useQuery({
    queryKey: credentialKeys.list(form.projectId),
    queryFn: () => listCredentials(form.projectId),
    enabled: open && !!form.projectId,
  });
  const allowedKinds = credentialKindsForFamily(form.osFamily);
  const credentials = (credentialsQuery.data ?? []).filter((c) => allowedKinds.includes(c.kind));

  const portText = form.port.trim();
  const port = portText === '' ? null : parsePort(portText);
  const errors = {
    project: form.projectId === '' ? t('form.projectRequired') : null,
    address: form.address.trim() === '' ? t('form.addressRequired') : null,
    credential: form.credentialId === '' ? t('form.credentialRequired') : null,
    port: portText !== '' && port === null ? th('form.portInvalid') : null,
  };
  const valid = !errors.project && !errors.address && !errors.credential && !errors.port;

  const mutation = useMutation({
    mutationFn: async () => {
      if (server) {
        const patch = changedFields(server, form, port);
        if (Object.keys(patch).length === 0) return server;
        return updateServer(server.id, server.osFamily, patch);
      }
      return registerServer({
        migrationProjectId: form.projectId,
        address: form.address,
        osFamily: form.osFamily,
        credentialId: form.credentialId,
        port,
        winrmScheme: form.scheme,
        verifyCert: form.verifyCert,
        useSudo: form.useSudo,
      });
    },
    onSuccess: (saved) => {
      void qc.invalidateQueries({ queryKey: physicalKeys.servers(form.projectId) });
      if (saved?.id) void qc.invalidateQueries({ queryKey: physicalKeys.server(saved.id) });
      onClose();
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (valid) mutation.mutate();
  };

  const setFamily = (osFamily: PhysicalOsFamily) =>
    setForm((f) => (f.osFamily === osFamily ? f : { ...f, osFamily, credentialId: '' }));

  const close = () => { mutation.reset(); onClose(); };
  const defaultPort = defaultServerPort(form.osFamily, form.scheme);

  return (
    <Modal open={open} title={server ? t('form.editTitle', { address: server.address }) : t('form.registerTitle')} onClose={close} wide>
      <form onSubmit={submit} className="space-y-4" noValidate>
        {!editing && (
          <Field label={th('project.label')} htmlFor="ps-project" error={touched ? errors.project : null}>
            {projectsQuery.isLoading ? <Loading /> : projectsQuery.isError ? (
              <ApiErrorAlert error={projectsQuery.error} onRetry={() => void projectsQuery.refetch()} />
            ) : (
              <select
                id="ps-project"
                className={inputClass}
                value={form.projectId}
                onChange={(e) => setForm((f) => ({ ...f, projectId: e.target.value, credentialId: '' }))}
              >
                <option value="">{th('project.select')}</option>
                {(projectsQuery.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            )}
          </Field>
        )}

        <Field label={t('form.address')} htmlFor="ps-address" hint={t('form.addressHint')} error={touched ? errors.address : null}>
          <input
            id="ps-address"
            className={inputClass}
            value={form.address}
            onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))}
            maxLength={255}
            autoComplete="off"
            spellCheck={false}
          />
        </Field>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-gray-700 dark:text-gray-300">{t('form.osFamily')}</legend>
          <div className="flex gap-4 text-sm">
            {(['windows', 'linux'] as const).map((fam) => (
              <label key={fam} className="flex items-center gap-2">
                <input type="radio" name="ps-family" value={fam} checked={form.osFamily === fam} onChange={() => setFamily(fam)} disabled={editing} />
                {t(`osFamily.${fam}`)}
              </label>
            ))}
          </div>
          <p className="text-xs text-gray-500 dark:text-gray-400">{editing ? t('form.osFamilyFixed') : t('form.osFamilyHint')}</p>
        </fieldset>

        <Field label={t(form.osFamily === 'windows' ? 'form.credentialWindows' : 'form.credentialLinux')} htmlFor="ps-credential" error={touched ? errors.credential : null}>
          {!form.projectId ? (
            <p className="text-xs text-gray-500">{t('form.projectFirst')}</p>
          ) : credentialsQuery.isLoading ? (
            <Loading />
          ) : credentialsQuery.isError ? (
            <ApiErrorAlert error={credentialsQuery.error} title={th('form.credentialsLoadFailed')} onRetry={() => void credentialsQuery.refetch()} />
          ) : credentials.length === 0 ? (
            <Notice tone="warning">
              {t(form.osFamily === 'windows' ? 'form.noWinrmCredentials' : 'form.noSshCredentials')}{' '}
              {perms.can('manageCredentials') ? (
                <Link href={`/${locale}/migration-center/credentials`} className="underline">{th('form.noWinrmCredentialsAdmin')}</Link>
              ) : (
                th('form.noWinrmCredentialsEngineer')
              )}
            </Notice>
          ) : (
            <select
              id="ps-credential"
              className={inputClass}
              value={form.credentialId}
              onChange={(e) => setForm((f) => ({ ...f, credentialId: e.target.value }))}
            >
              <option value="">{th('form.credentialSelect')}</option>
              {credentials.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.domain ? `${c.domain}\\` : ''}{c.username}) · {tc(`kinds.${c.kind}`)}
                </option>
              ))}
            </select>
          )}
        </Field>

        {form.osFamily === 'windows' && (
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium text-gray-700 dark:text-gray-300">{th('form.scheme')}</legend>
            <div className="flex gap-4 text-sm">
              {(['https', 'http'] as const).map((s) => (
                <label key={s} className="flex items-center gap-2">
                  <input type="radio" name="ps-scheme" value={s} checked={form.scheme === s} onChange={() => setForm((f) => ({ ...f, scheme: s }))} />
                  {s === 'https' ? th('form.schemeHttps') : th('form.schemeHttp')}
                </label>
              ))}
            </div>
            {form.scheme === 'http' && <Notice tone="warning">{th('form.httpWarning')}</Notice>}
          </fieldset>
        )}

        <Field label={th('form.port')} htmlFor="ps-port" hint={t('form.portHint', { port: defaultPort })} error={touched ? errors.port : null}>
          <input
            id="ps-port"
            className={`${inputClass} max-w-[10rem]`}
            inputMode="numeric"
            placeholder={String(defaultPort)}
            value={form.port}
            onChange={(e) => setForm((f) => ({ ...f, port: e.target.value }))}
          />
        </Field>

        {form.osFamily === 'windows' && form.scheme === 'https' && (
          <div className="space-y-2">
            <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
              <input type="checkbox" checked={form.verifyCert} onChange={(e) => setForm((f) => ({ ...f, verifyCert: e.target.checked }))} className="h-4 w-4 rounded border-gray-300" />
              {th('form.verifyCert')}
            </label>
            {!form.verifyCert && <Notice tone="warning">{th('form.verifyCertOffWarning')}</Notice>}
          </div>
        )}

        {form.osFamily === 'linux' && (
          <div className="space-y-2">
            <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
              <input type="checkbox" checked={form.useSudo} onChange={(e) => setForm((f) => ({ ...f, useSudo: e.target.checked }))} className="h-4 w-4 rounded border-gray-300" />
              {t('form.useSudo')}
            </label>
            <p className="text-xs text-gray-500 dark:text-gray-400">{t('form.useSudoHint')}</p>
            <Notice tone="info">{t('form.hostKeyNote')}</Notice>
          </div>
        )}

        {mutation.isError && <ServerApiError op={editing ? 'update' : 'register'} error={mutation.error} title={t('form.saveFailed')} />}

        <div className="flex justify-end gap-2">
          <button type="button" className={secondaryButtonClass} onClick={close}>{th('common.cancel')}</button>
          <button type="submit" className={primaryButtonClass} disabled={mutation.isPending || (touched && !valid)}>
            {mutation.isPending ? th('form.saving') : editing ? th('form.submitEdit') : th('form.submitRegister')}
          </button>
        </div>
      </form>
    </Modal>
  );
}
