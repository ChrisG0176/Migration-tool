'use client';

import { ProjectScope } from '@/components/hyperv/ProjectPicker';
import { ServersPanel } from '@/components/physical/ServersPanel';

export default function PhysicalServersPage() {
  return <ProjectScope>{(projectId) => <ServersPanel projectId={projectId} />}</ProjectScope>;
}
