'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { clsx } from 'clsx';
import { AlertTriangle, Loader2, X } from 'lucide-react';
import { describeApiError } from '@/lib/api/errors';
import { TONE_CLASSES, type Tone } from '@/lib/hyperv/presentation';

// ─── Badges ──────────────────────────────────────────────────────────────────

export function ToneBadge({ tone, children, title }: { tone: Tone; children: ReactNode; title?: string }) {
  return (
    <span
      title={title}
      className={clsx('inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium', TONE_CLASSES[tone])}
    >
      {children}
    </span>
  );
}

// ─── Unknown-aware values ────────────────────────────────────────────────────

/** Renders `value`, or a muted "Unknown" (or a custom fallback) for null/undefined/empty. Never 0. */
export function Val({ value, fallback }: { value: ReactNode | null | undefined; fallback?: ReactNode }) {
  const t = useTranslations('hyperv.common');
  if (value === null || value === undefined || value === '') {
    return <span className="italic text-gray-400 dark:text-gray-500">{fallback ?? t('unknown')}</span>;
  }
  return <>{value}</>;
}

export function DateTimeText({ value, fallback }: { value: string | null | undefined; fallback?: ReactNode }) {
  const locale = useLocale();
  if (!value) return <Val value={null} fallback={fallback} />;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return <Val value={value} />;
  return <time dateTime={value}>{d.toLocaleString(locale)}</time>;
}

export function TriState({ value }: { value: boolean | null | undefined }) {
  const t = useTranslations('hyperv.common');
  if (value === true) return <>{t('yes')}</>;
  if (value === false) return <>{t('no')}</>;
  return <Val value={null} />;
}

// ─── Layout helpers ──────────────────────────────────────────────────────────

export function Section({ title, actions, children }: { title: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-gray-800 dark:text-gray-200">{title}</h2>
        {actions}
      </div>
      {children}
    </section>
  );
}

export function DefinitionList({ items }: { items: { label: ReactNode; value: ReactNode }[] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
      {items.map((item, i) => (
        <div key={i} className="min-w-0">
          <dt className="text-xs font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">{item.label}</dt>
          <dd className="mt-0.5 break-words text-gray-900 dark:text-gray-100">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Notice({ tone, children }: { tone: 'warning' | 'danger' | 'info' | 'success'; children: ReactNode }) {
  const cls = {
    warning: 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200',
    danger: 'border-red-300 bg-red-50 text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200',
    info: 'border-blue-300 bg-blue-50 text-blue-900 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-200',
    success: 'border-green-300 bg-green-50 text-green-900 dark:border-green-800 dark:bg-green-950/40 dark:text-green-200',
  }[tone];
  return (
    <div role={tone === 'danger' ? 'alert' : 'status'} className={clsx('rounded-lg border px-3 py-2 text-sm', cls)}>
      {children}
    </div>
  );
}

export const inputClass =
  'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 disabled:opacity-60 dark:border-gray-700 dark:bg-gray-800 dark:text-white';
export const primaryButtonClass =
  'inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50';
export const secondaryButtonClass =
  'inline-flex items-center gap-1.5 rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800';
export const dangerButtonClass =
  'inline-flex items-center gap-1.5 rounded-lg border border-red-300 px-3 py-1.5 text-sm font-medium text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-red-800 dark:text-red-300 dark:hover:bg-red-950/40';

// ─── Errors and query states ─────────────────────────────────────────────────

/** Shows the backend's own message, validation details, HTTP status and request ID. */
export function ApiErrorAlert({ error, title, onRetry, children }: {
  error: unknown;
  title?: string;
  onRetry?: () => void;
  children?: ReactNode;
}) {
  const t = useTranslations('hyperv.common');
  const info = describeApiError(error);
  const hint =
    info.status === null ? t('networkError')
      : info.status === 401 ? t('unauthorized')
        : info.status === 403 ? t('forbidden')
          : info.status === 404 ? t('notFound')
            : null;
  return (
    <div role="alert" className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
        <div className="min-w-0 flex-1 space-y-1">
          <p className="font-medium">
            {title ?? t('requestFailed')}
            {info.status !== null && <span className="ml-2 font-normal opacity-75">{t('httpStatus', { status: info.status })}</span>}
          </p>
          <p className="break-words">{info.message}</p>
          {info.details.length > 0 && (
            <ul className="list-disc pl-5">
              {info.details.map((d, i) => <li key={i} className="break-words">{d}</li>)}
            </ul>
          )}
          {hint && <p className="opacity-90">{hint}</p>}
          {children}
          {(info.requestId ?? info.correlationId) && (
            <p className="font-mono text-xs opacity-75">{t('requestId', { id: (info.requestId ?? info.correlationId) as string })}</p>
          )}
          {onRetry && (
            <button type="button" onClick={onRetry} className="text-xs font-medium underline">
              {t('retry')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function Loading({ label }: { label?: string }) {
  const t = useTranslations('hyperv.common');
  return (
    <div className="flex items-center gap-2 py-6 text-sm text-gray-500 dark:text-gray-400" role="status">
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
      {label ?? t('loading')}
    </div>
  );
}

interface QueryLike<T> {
  data: T | undefined;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  refetch: () => unknown;
}

/** Loading / error / empty handling for one query; children render only with data. */
export function QueryState<T>({ query, isEmpty, emptyMessage, errorTitle, children }: {
  query: QueryLike<T>;
  isEmpty?: (data: T) => boolean;
  emptyMessage?: ReactNode;
  errorTitle?: string;
  children: (data: T) => ReactNode;
}) {
  if (query.isLoading) return <Loading />;
  if (query.isError) return <ApiErrorAlert error={query.error} title={errorTitle} onRetry={() => void query.refetch()} />;
  if (query.data === undefined) return <Loading />;
  if (isEmpty?.(query.data)) {
    return <p className="py-6 text-center text-sm text-gray-500 dark:text-gray-400">{emptyMessage}</p>;
  }
  return <>{children(query.data)}</>;
}

// ─── Modal ───────────────────────────────────────────────────────────────────

export function Modal({ open, title, onClose, children, wide }: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  const t = useTranslations('hyperv.common');
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    ref.current?.querySelector<HTMLElement>('input, select, textarea, button')?.focus();
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/50 p-4 backdrop-blur-sm">
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={clsx('w-full rounded-xl bg-white p-6 shadow-xl dark:bg-gray-900', wide ? 'max-w-2xl' : 'max-w-lg')}
      >
        <div className="mb-4 flex items-start justify-between gap-4">
          <h3 className="text-lg font-semibold text-gray-900 dark:text-white">{title}</h3>
          <button type="button" onClick={onClose} aria-label={t('close')} className="rounded p-1 text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800">
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Field({ label, htmlFor, hint, error, children }: {
  label: ReactNode;
  htmlFor: string;
  hint?: ReactNode;
  error?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1">
      <label htmlFor={htmlFor} className="block text-sm font-medium text-gray-700 dark:text-gray-300">{label}</label>
      {children}
      {hint && <p className="text-xs text-gray-500 dark:text-gray-400">{hint}</p>}
      {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}
    </div>
  );
}

export function Table({ head, children }: { head: ReactNode[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-gray-200 dark:border-gray-800">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-gray-200 bg-gray-50 dark:border-gray-800 dark:bg-gray-900/50">
            {head.map((h, i) => (
              <th key={i} className="whitespace-nowrap px-3 py-2 text-left text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100 text-gray-700 dark:divide-gray-800 dark:text-gray-300">{children}</tbody>
      </table>
    </div>
  );
}

export const tdClass = 'px-3 py-2 align-top';
