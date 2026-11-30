'use client';

import { useTranslations } from 'next-intl';
import { clsx } from 'clsx';
import type { AssessmentFindingV1 } from '@pwt-ms/types';
import type { PhysicalServerDetail } from '@/lib/api/physical';
import { countFindingKinds, evidenceRows, findingKind, findingTone, sortFindings } from '@/lib/physical/presentation';
import { DateTimeText, Notice, Section, ToneBadge, Val } from '@/components/hyperv/common';

const KIND_BORDER = {
  blocker: 'border-red-300 bg-red-50/60 dark:border-red-800 dark:bg-red-950/30',
  unknown: 'border-dashed border-gray-400 bg-gray-50 dark:border-gray-600 dark:bg-gray-900/40',
  warning: 'border-amber-300 bg-amber-50/50 dark:border-amber-800 dark:bg-amber-950/20',
  info: 'border-blue-200 bg-blue-50/40 dark:border-blue-900 dark:bg-blue-950/20',
} as const;

function FindingCard({ finding }: { finding: AssessmentFindingV1 }) {
  const t = useTranslations('physical.findings');
  const kind = findingKind(finding);
  const evidence = evidenceRows(finding.evidence);
  return (
    <li className={clsx('rounded-lg border p-3', KIND_BORDER[kind])}>
      <div className="flex flex-wrap items-center gap-2">
        <ToneBadge tone={findingTone(finding)}>{t(`kind.${kind}`)}</ToneBadge>
        {kind === 'unknown' && <ToneBadge tone="neutral">{t(`severity.${finding.severity}`)}</ToneBadge>}
        <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">{finding.title}</h3>
        {finding.ref && <span className="font-mono text-xs text-gray-500">{finding.ref}</span>}
      </div>
      {kind === 'unknown' && <p className="mt-1 text-xs font-medium text-gray-700 dark:text-gray-300">{t('unknownHint')}</p>}
      <p className="mt-2 text-sm text-gray-800 dark:text-gray-200">{finding.explanation}</p>
      {evidence.length > 0 && (
        <div className="mt-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">{t('evidence')}</p>
          <table className="mt-1 text-xs">
            <tbody>
              {evidence.map((row) => (
                <tr key={row.key}>
                  <th scope="row" className="py-0.5 pr-4 text-left align-top font-mono font-normal text-gray-500">{row.key}</th>
                  <td className="break-all py-0.5 font-mono text-gray-800 dark:text-gray-200"><Val value={row.value} fallback="null" /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {finding.correctiveActions.length > 0 && (
        <div className="mt-2">
          <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">{t('actions')}</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm text-gray-800 dark:text-gray-200">
            {finding.correctiveActions.map((a, i) => <li key={i}>{a}</li>)}
          </ul>
        </div>
      )}
      <p className="mt-2 font-mono text-[11px] text-gray-400">{finding.ruleId} v{finding.ruleVersion}</p>
    </li>
  );
}

/** Discovery-time findings (§4b M2-04): blockers first, unknown never shown as passed. */
export function FindingsSection({ server }: { server: PhysicalServerDetail }) {
  const t = useTranslations('physical.findings');
  const findings = sortFindings(server.findings ?? []);
  const counts = countFindingKinds(server.findings ?? []);
  const evaluated = !!server.findingsEvaluatedAt;

  return (
    <Section
      title={t('title')}
      actions={
        evaluated ? (
          <div className="flex flex-wrap gap-1.5">
            <ToneBadge tone={counts.blocker > 0 ? 'danger' : 'neutral'}>{t('countBlocker', { count: counts.blocker })}</ToneBadge>
            <ToneBadge tone="neutral">{t('countUnknown', { count: counts.unknown })}</ToneBadge>
            <ToneBadge tone={counts.warning > 0 ? 'warning' : 'neutral'}>{t('countWarning', { count: counts.warning })}</ToneBadge>
            {counts.info > 0 && <ToneBadge tone="info">{t('countInfo', { count: counts.info })}</ToneBadge>}
          </div>
        ) : undefined
      }
    >
      {!evaluated ? (
        <Notice tone="info">{t('notEvaluated')}</Notice>
      ) : (
        <div className="space-y-3">
          <p className="text-xs text-gray-500">
            {t('evaluatedAt')}: <DateTimeText value={server.findingsEvaluatedAt} />
            {server.findingsRulesVersion && <> · {t('rulesVersion')}: <span className="font-mono">{server.findingsRulesVersion}</span></>}
          </p>
          {counts.blocker > 0 && <Notice tone="danger">{t('blockersPresent', { count: counts.blocker })}</Notice>}
          {findings.length === 0 ? (
            <Notice tone="success">{t('none')}</Notice>
          ) : (
            <ul className="space-y-3">
              {findings.map((f, i) => <FindingCard key={`${f.ruleId}-${f.ref ?? ''}-${i}`} finding={f} />)}
            </ul>
          )}
          <p className="text-xs text-gray-500">{t('scopeNote')}</p>
        </div>
      )}
    </Section>
  );
}
