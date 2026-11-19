'use client';

import { ProjectScope } from '@/components/hyperv/ProjectPicker';
import { CredentialsPanel } from '@/components/hyperv/CredentialsPanel';

export default function CredentialsPage() {
  return (
    <ProjectScope>
      {(projectId, projectName) => <CredentialsPanel projectId={projectId} projectName={projectName} />}
    </ProjectScope>
  );
}
