'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { ProjectScope } from '@/components/hyperv/ProjectPicker';
import { VmInventory } from '@/components/hyperv/VmInventory';
import { Loading } from '@/components/hyperv/common';

function VmInventoryFromQuery() {
  const params = useSearchParams();
  const hostId = params.get('hostId');
  return (
    <ProjectScope>
      {(projectId) => <VmInventory key={`${projectId}:${hostId ?? ''}`} projectId={projectId} initialHostId={hostId} />}
    </ProjectScope>
  );
}

export default function HyperVVmInventoryPage() {
  return (
    <Suspense fallback={<Loading />}>
      <VmInventoryFromQuery />
    </Suspense>
  );
}
