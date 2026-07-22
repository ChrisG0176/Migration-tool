import { create } from 'zustand';
import { persist } from 'zustand/middleware';

type ActiveTab = 'dashboard' | 'discovery' | 'projects' | 'validation' | 'monitoring' | 'reports';

interface MigrationCenterStore {
  activeProjectId: string | null;
  activeTab: ActiveTab;
  discoveryType: 'hyperv' | 'standalone';
  setActiveProject: (id: string | null) => void;
  setActiveTab: (tab: ActiveTab) => void;
  setDiscoveryType: (type: 'hyperv' | 'standalone') => void;
}

export const useMigrationCenterStore = create<MigrationCenterStore>()(
  persist(
    (set) => ({
      activeProjectId: null,
      activeTab: 'dashboard',
      discoveryType: 'hyperv',
      setActiveProject: (id) => set({ activeProjectId: id }),
      setActiveTab: (tab) => set({ activeTab: tab }),
      setDiscoveryType: (type) => set({ discoveryType: type }),
    }),
    { name: 'nf-migration-center' },
  ),
);
