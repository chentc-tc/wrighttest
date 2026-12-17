import type { Directory } from '../components/catalog';
import { useOutletContext } from 'react-router-dom';
import type { ProjectWorkspace } from '../types';

export type ProjectShellOutletContext = {
  project: ProjectWorkspace;
  catalog: Directory;
  reloadProject: () => Promise<void>;
  removeChecks: (testIds: string[]) => void;
  applyCheckOrder: (checkIds: string[]) => void;
};

export function useProjectShell() {
  return useOutletContext<ProjectShellOutletContext>();
}


