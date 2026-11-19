'use client';

import { useRef, useState, type FormEvent } from 'react';
import { useTranslations } from 'next-intl';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import {
  CREDENTIAL_KINDS,
  createCredential,
  deleteCredential,
  listCredentials,
  type CredentialKind,
  type CredentialMetadata,
} from '@/lib/api/credentials';
import { isApiStatus } from '@/lib/api/errors';
import { usePermissions } from '@/lib/auth/use-permissions';
import {
  ApiErrorAlert,
  DateTimeText,
  Field,
  Loading,
  Modal,
  Notice,
  QueryState,
  Section,
  Table,
  Val,
  dangerButtonClass,
  inputClass,
  primaryButtonClass,
  secondaryButtonClass,
  tdClass,
} from './common';

export const credentialKeys = {
  list: (projectId: string | null) => ['credentials', projectId ?? 'all'] as const,
};

export function CredentialsPanel({ projectId, projectName }: { projectId: string; projectName: string }) {
  const t = useTranslations('credentials');
  const perms = usePermissions();
  const canList = perms.can('listCredentials');
  const canManage = perms.can('manageCredentials');
  const qc = useQueryClient();

  const [createOpen, setCreateOpen] = useState(false);
  const [toDelete, setToDelete] = useState<CredentialMetadata | null>(null);

  const query = useQuery({
    queryKey: credentialKeys.list(projectId),
    queryFn: () => listCredentials(projectId),
    enabled: canList,
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteCredential(id),
    onSuccess: () => {
      setToDelete(null);
      void qc.invalidateQueries({ queryKey: ['credentials'] });
    },
  });

  if (perms.isLoading) return <Loading />;
  if (!canList) return <Notice tone="info">{t('noAccess')}</Notice>;

  return (
    <Section
      title={t('title')}
      actions={
        canManage ? (
          <button type="button" className={primaryButtonClass} onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden /> {t('add')}
          </button>
        ) : undefined
      }
    >
      <p className="mb-3 text-xs text-gray-500 dark:text-gray-400">{t('subtitle')}</p>
      {!canManage && <div className="mb-3"><Notice tone="info">{t('adminOnly')}</Notice></div>}

      {deleteMutation.isError && (
        <div className="mb-3">
          <ApiErrorAlert error={deleteMutation.error} title={t('deleteFailed')}>
            {isApiStatus(deleteMutation.error, 409) && <p>{t('inUse')}</p>}
          </ApiErrorAlert>
        </div>
      )}

      <QueryState query={query} isEmpty={(d) => d.length === 0} emptyMessage={t('empty')}>
        {(rows) => (
          <Table head={[t('name'), t('kind'), t('username'), t('domain'), t('createdAt'), t('lastUsed'), ...(canManage ? [t('actions')] : [])]}>
            {rows.map((c) => (
              <tr key={c.id}>
                <td className={`${tdClass} font-medium`}>{c.name}</td>
                <td className={tdClass}>{(CREDENTIAL_KINDS as readonly string[]).includes(c.kind) ? t(`kinds.${c.kind}`) : c.kind}</td>
                <td className={tdClass}>{c.username}</td>
                <td className={tdClass}><Val value={c.domain} fallback="—" /></td>
                <td className={tdClass}><DateTimeText value={c.createdAt} /></td>
                <td className={tdClass}><DateTimeText value={c.lastUsedAt ?? null} fallback="—" /></td>
                {canManage && (
                  <td className={tdClass}>
                    <button
                      type="button"
                      className={dangerButtonClass}
                      onClick={() => { deleteMutation.reset(); setToDelete(c); }}
                      disabled={deleteMutation.isPending}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden /> {t('delete')}
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </Table>
        )}
      </QueryState>

      {canManage && (
        <CreateCredentialDialog
          open={createOpen}
          onClose={() => setCreateOpen(false)}
          projectId={projectId}
          projectName={projectName}
        />
      )}

      <ConfirmDialog
        open={toDelete !== null}
        title={t('deleteTitle')}
        description={toDelete ? t('deleteDescription', { name: toDelete.name }) : ''}
        confirmLabel={t('deleteConfirm')}
        variant="danger"
        onCancel={() => setToDelete(null)}
        onConfirm={() => { if (toDelete) deleteMutation.mutate(toDelete.id); setToDelete(null); }}
      />
    </Section>
  );
}

/**
 * Create form. The secret and passphrase live only in uncontrolled inputs:
 * they are read when the request is built (inside mutationFn, so they never
 * become mutation `variables` held by TanStack Query), and the inputs are
 * cleared as soon as the request settles, success or failure.
 */
function CreateCredentialDialog({ open, onClose, projectId, projectName }: {
  open: boolean;
  onClose: () => void;
  projectId: string;
  projectName: string;
}) {
  const t = useTranslations('credentials');
  const tc = useTranslations('hyperv.common');
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [kind, setKind] = useState<CredentialKind>('winrm');
  const [username, setUsername] = useState('');
  const [domain, setDomain] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const secretRef = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const passphraseRef = useRef<HTMLInputElement>(null);

  const clearSecrets = () => {
    if (secretRef.current) secretRef.current.value = '';
    if (passphraseRef.current) passphraseRef.current.value = '';
  };

  const mutation = useMutation({
    mutationFn: () =>
      createCredential({
        name,
        kind,
        username,
        domain,
        secret: secretRef.current?.value ?? '',
        passphrase: passphraseRef.current?.value || undefined,
        migrationProjectId: projectId,
      }),
    onSettled: clearSecrets,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['credentials'] });
      setName(''); setUsername(''); setDomain(''); setKind('winrm');
      onClose();
    },
  });

  const close = () => {
    clearSecrets();
    mutation.reset();
    setFormError(null);
    onClose();
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !username.trim() || !secretRef.current?.value) {
      setFormError(t('form.required'));
      return;
    }
    setFormError(null);
    mutation.mutate();
  };

  return (
    <Modal open={open} title={t('form.title')} onClose={close}>
      <form onSubmit={submit} className="space-y-4" autoComplete="off">
        <p className="text-xs text-gray-500 dark:text-gray-400">{t('form.scope', { project: projectName })}</p>
        <Field label={t('form.name')} htmlFor="cred-name" hint={t('form.nameHint')}>
          <input id="cred-name" className={inputClass} value={name} onChange={(e) => setName(e.target.value)} maxLength={200} required />
        </Field>
        <Field label={t('form.kind')} htmlFor="cred-kind">
          <select id="cred-kind" className={inputClass} value={kind} onChange={(e) => setKind(e.target.value as CredentialKind)}>
            {CREDENTIAL_KINDS.map((k) => <option key={k} value={k}>{t(`kinds.${k}`)}</option>)}
          </select>
        </Field>
        <Field label={t('form.username')} htmlFor="cred-user" hint={kind === 'winrm' ? t('form.usernameHint') : undefined}>
          <input id="cred-user" className={inputClass} value={username} onChange={(e) => setUsername(e.target.value)} maxLength={256} autoComplete="off" required />
        </Field>
        {kind === 'winrm' && (
          <Field label={t('form.domain')} htmlFor="cred-domain">
            <input id="cred-domain" className={inputClass} value={domain} onChange={(e) => setDomain(e.target.value)} maxLength={256} autoComplete="off" />
          </Field>
        )}
        <Field label={kind === 'ssh-key' ? t('form.secretKey') : t('form.secretPassword')} htmlFor="cred-secret" hint={t('form.secretHint')}>
          {kind === 'ssh-key' ? (
            <textarea
              id="cred-secret"
              ref={secretRef}
              className={`${inputClass} font-mono`}
              rows={6}
              spellCheck={false}
              autoComplete="off"
              defaultValue=""
            />
          ) : (
            <input id="cred-secret" ref={secretRef} type="password" className={inputClass} autoComplete="new-password" defaultValue="" />
          )}
        </Field>
        {kind === 'ssh-key' && (
          <Field label={t('form.passphrase')} htmlFor="cred-pass">
            <input id="cred-pass" ref={passphraseRef} type="password" className={inputClass} autoComplete="new-password" defaultValue="" />
          </Field>
        )}
        {formError && <Notice tone="danger">{formError}</Notice>}
        {mutation.isError && <ApiErrorAlert error={mutation.error} title={t('form.saveFailed')} />}
        <div className="flex justify-end gap-2">
          <button type="button" className={secondaryButtonClass} onClick={close}>{tc('cancel')}</button>
          <button type="submit" className={primaryButtonClass} disabled={mutation.isPending}>
            {mutation.isPending ? t('form.saving') : t('form.submit')}
          </button>
        </div>
      </form>
    </Modal>
  );
}
