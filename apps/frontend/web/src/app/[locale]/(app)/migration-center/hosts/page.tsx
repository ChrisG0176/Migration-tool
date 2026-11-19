'use client';

import { ProjectScope } from '@/components/hyperv/ProjectPicker';
import { HostsPanel } from '@/components/hyperv/HostsPanel';

export default function HyperVHostsPage() {
  return <ProjectScope>{(projectId) => <HostsPanel projectId={projectId} />}</ProjectScope>;
}
