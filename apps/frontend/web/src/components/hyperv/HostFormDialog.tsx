'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { HyperVHostRole } from '@pwt-ms/types';
import { listCredentials } from '@/lib/api/credentials';
import {
  hypervKeys,
  registerHost,
  updateHost,
  type HyperVHostRecord,
  type WinRmScheme,
} from '@/lib/api/hyperv';
import { usePermissions } from '@/lib/auth/use-permissions';
import { defaultWinRmPort, parsePort, portAfterSchemeChange } from '@/lib/hyperv/presentation';
import { credentialKeys } from './CredentialsPanel';
import { ApiErrorAlert, Field, Loading, Modal, Notice, inputClass, primaryButtonClass, secondaryButtonClass } from './common';

const ROLES: HyperVHostRole[] = ['source', 'target', 'both'];

interface FormState {
  address: string;
  role: HyperVHostRole;
  credentialId: string;
  scheme: WinRmScheme;
  port: string;
  verifyCert: boolean;
}

function initialState(host?: HyperVHostRecord | null): FormState {
  if (host) {
    return {
      address: host.address,
      role: host.role,
      credentialId: host.credentialId ?? '',
      scheme: host.winrmScheme,
      port: String(host.winrmPort),
      verifyCert: host.verifyCert,
    };
  }
  return { address: '', role: 'source', credentialId: '', scheme: 'https', port: String(defaultWinRmPort('https')), verifyCert: true };
}

/** Register (POST /hosts) or edit (PATCH /hosts/:id) a Hyper-V host. */
export function HostFormDialog({ open, onClose, projectId, host }: {
  open: boolean;
  onClose: () => void;
  projectId: string;
  /** When set, the dialog edits this host. */
  host?: HyperVHostRecord | null;
}) {
  const t = useTranslations('hyperv');
  const locale = useLocale();
  const qc = useQueryClient();
  const perms = usePermissions();
  const [form, setForm] = useState<FormState>(() => initialState(host));
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    if (open) { setForm(initialState(host)); setTouched(false); }
  }, [open, host]);

  const credentialsQuery = useQuery({
    queryKey: credentialKeys.list(projectId),
    queryFn: () => listCredentials(projectId),
    enabled: open,
  });
  const winrmCredentials = (credentialsQuery.data ?? []).filter((c) => c.kind === 'winrm');

  const port = parsePort(form.port);
  const errors = {
    address: form.address.trim() === '' ? t('form.addressRequired') : null,
    credential: form.credentialId === '' ? t('form.credentialRequired') : null,
    port: port === null ? t('form.portInvalid') : null,
  };
  const valid = !errors.address && !errors.credential && !errors.port;

  const mutation = useMutation({
    mutationFn: () => {
      const body = {
        address: form.address.trim(),
        role: form.role,
        credentialId: form.credentialId,
        winrmScheme: form.scheme,
        winrmPort: port as number,
        verifyCert: form.verifyCert,
      };
      return host ? updateHost(host.id, body) : registerHost({ migrationProjectId: projectId, ...body });
    },
    onSuccess: (saved) => {
      void qc.invalidateQueries({ queryKey: hypervKeys.hosts(projectId) });
      if (saved?.id) void qc.invalidateQueries({ queryKey: hypervKeys.host(saved.id) });
      onClose();
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (valid) mutation.mutate();
  };

  const setScheme = (scheme: WinRmScheme) =>
    setForm((f) => ({ ...f, scheme, port: portAfterSchemeChange(f.port, f.scheme, scheme) }));

  const close = () => { mutation.reset(); onClose(); };

  return (
    <Modal open={open} title={host ? t('form.editTitle', { address: host.address }) : t('form.registerTitle')} onClose={close} wide>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label={t('form.address')} htmlFor="hv-address" hint={t('form.addressHint')} error={touched ? errors.address : null}>
          <input
            id="hv-address"
            className={inputClass}
            value={form.address}
            onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))}
            maxLength={255}
            autoComplete="off"
            spellCheck={false}
          />
        </Field>

        <Field label={t('form.role')} htmlFor="hv-role">
          <select id="hv-role" className={inputClass} value={form.role} onChange={(e) => setForm((f) => ({ ...f, role: e.target.value as HyperVHostRole }))}>
            {ROLES.map((r) => <option key={r} value={r}>{t(`role.${r}`)}</option>)}
          </select>
        </Field>

        <Field label={t('form.credential')} htmlFor="hv-credential" error={touched ? errors.credential : null}>
          {credentialsQuery.isLoading ? (
            <Loading />
          ) : credentialsQuery.isError ? (
            <ApiErrorAlert error={credentialsQuery.error} title={t('form.credentialsLoadFailed')} onRetry={() => void credentialsQuery.refetch()} />
          ) : winrmCredentials.length === 0 ? (
            <Notice tone="warning">
              {t('form.noWinrmCredentials')}{' '}
              {perms.can('manageCredentials') ? (
                <Link href={`/${locale}/migration-center/credentials`} className="underline">{t('form.noWinrmCredentialsAdmin')}</Link>
              ) : (
                t('form.noWinrmCredentialsEngineer')
              )}
            </Notice>
          ) : (
            <select
              id="hv-credential"
              className={inputClass}
              value={form.credentialId}
              onChange={(e) => setForm((f) => ({ ...f, credentialId: e.target.value }))}
            >
              <option value="">{t('form.credentialSelect')}</option>
              {winrmCredentials.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.domain ? `${c.domain}\\` : ''}{c.username})
                </option>
              ))}
            </select>
          )}
        </Field>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium text-gray-700 dark:text-gray-300">{t('form.scheme')}</legend>
          <div className="flex gap-4 text-sm">
            {(['https', 'http'] as const).map((s) => (
              <label key={s} className="flex items-center gap-2">
                <input type="radio" name="hv-scheme" value={s} checked={form.scheme === s} onChange={() => setScheme(s)} />
                {s === 'https' ? t('form.schemeHttps') : t('form.schemeHttp')}
              </label>
            ))}
          </div>
          {form.scheme === 'http' && <Notice tone="warning">{t('form.httpWarning')}</Notice>}
        </fieldset>

        <Field label={t('form.port')} htmlFor="hv-port" hint={t('form.portHint')} error={touched ? errors.port : null}>
          <input
            id="hv-port"
            className={`${inputClass} max-w-[10rem]`}
            inputMode="numeric"
            value={form.port}
            onChange={(e) => setForm((f) => ({ ...f, port: e.target.value }))}
          />
        </Field>

        {form.scheme === 'https' && (
          <div className="space-y-2">
            <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
              <input
                type="checkbox"
                checked={form.verifyCert}
                onChange={(e) => setForm((f) => ({ ...f, verifyCert: e.target.checked }))}
                className="h-4 w-4 rounded border-gray-300"
              />
              {t('form.verifyCert')}
            </label>
            {!form.verifyCert && <Notice tone="warning">{t('form.verifyCertOffWarning')}</Notice>}
          </div>
        )}

        {mutation.isError && <ApiErrorAlert error={mutation.error} title={t('form.saveFailed')} />}

        <div className="flex justify-end gap-2">
          <button type="button" className={secondaryButtonClass} onClick={close}>{t('common.cancel')}</button>
          <button type="submit" className={primaryButtonClass} disabled={mutation.isPending || (touched && !valid)}>
            {mutation.isPending ? t('form.saving') : host ? t('form.submitEdit') : t('form.submitRegister')}
          </button>
        </div>
      </form>
    </Modal>
  );
}
