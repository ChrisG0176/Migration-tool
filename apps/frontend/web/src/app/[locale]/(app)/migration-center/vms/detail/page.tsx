'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { VmDetail } from '@/components/hyperv/VmDetail';
import { Loading } from '@/components/hyperv/common';

function VmDetailFromQuery() {
  const t = useTranslations('hyperv.vmDetail');
  const id = useSearchParams().get('id');
  if (!id) return <p className="text-sm text-gray-500">{t('missingId')}</p>;
  return <VmDetail vmId={id} />;
}

export default function HyperVVmDetailPage() {
  return (
    <Suspense fallback={<Loading />}>
      <VmDetailFromQuery />
    </Suspense>
  );
}
