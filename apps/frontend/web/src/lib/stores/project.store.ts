import { create } from 'zustand';
import { persist } from 'zustand/middleware';

interface ProjectStore {
  currentProjectId: string | null;
  setCurrentProject: (id: string | null) => void;
}

export const useProjectStore = create<ProjectStore>()(
  persist(
    (set) => ({
      currentProjectId: null,
      setCurrentProject: (id) => set({ currentProjectId: id }),
    }),
    { name: 'nf-project' },
  ),
);
