'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ServerDetail } from '@/components/physical/ServerDetail';
import { Loading } from '@/components/hyperv/common';

// Query parameters instead of a dynamic segment keep the page compatible with
// the static export used by the desktop (Tauri) build (same as hosts/detail).
function ServerDetailFromQuery() {
  const t = useTranslations('physical.detail');
  const params = useSearchParams();
  const id = params.get('id');
  if (!id) return <p className="text-sm text-gray-500">{t('missingId')}</p>;
  return <ServerDetail serverId={id} highlightRunId={params.get('run')} />;
}

export default function PhysicalServerDetailPage() {
  return (
    <Suspense fallback={<Loading />}>
      <ServerDetailFromQuery />
    </Suspense>
  );
}
