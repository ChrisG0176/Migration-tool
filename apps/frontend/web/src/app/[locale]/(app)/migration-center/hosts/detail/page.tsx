'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { HostDetail } from '@/components/hyperv/HostDetail';
import { Loading } from '@/components/hyperv/common';

// Query parameters instead of a dynamic segment keep the page compatible with
// the static export used by the desktop (Tauri) build.
function HostDetailFromQuery() {
  const t = useTranslations('hyperv.detail');
  const params = useSearchParams();
  const id = params.get('id');
  if (!id) return <p className="text-sm text-gray-500">{t('missingId')}</p>;
  return <HostDetail hostId={id} highlightRunId={params.get('run')} />;
}

export default function HyperVHostDetailPage() {
  return (
    <Suspense fallback={<Loading />}>
      <HostDetailFromQuery />
    </Suspense>
  );
}
