import type { RestorationObject, SavedProject, Surface } from '../../platform/projects/types';
import type { JournalWrite, PendingAttachment } from '../../platform/vault/project-store';
import type { LocalVault } from '../../platform/vault/vault';
import type { Language } from '../account-access/types';

export type SurfaceWorkspaceProps = {
  project: SavedProject;
  object: RestorationObject;
  surface: Surface;
  vault: LocalVault;
  language: Language;
  busy: boolean;
  onRun: (task: () => Promise<void>) => Promise<boolean>;
  onSave: (
    project: SavedProject,
    attachment?: PendingAttachment,
    journal?: JournalWrite | JournalWrite[],
  ) => Promise<void>;
  onNavigate: (href: string) => void;
};
