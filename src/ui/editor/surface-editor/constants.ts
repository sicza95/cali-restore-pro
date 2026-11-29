import type { IconName } from '../../icon/types';
import type { SurfaceEditorMode, SurfaceEditorPanel } from './types';

export const surfaceEditorControl = (key: string) => `surface.editor.${key}`;

export const modeButtons = [
  { id: 'image', icon: 'photo' },
  { id: 'crop', icon: 'frame' },
  { id: 'measure', icon: 'measure' },
  { id: 'brush', icon: 'brush' },
  { id: 'pen', icon: 'pen' },
] as const satisfies readonly { id: SurfaceEditorMode; icon: IconName }[];

export const panelButtons = [
  { id: 'layers', icon: 'layers' },
  { id: 'history', icon: 'list' },
] as const satisfies readonly { id: SurfaceEditorPanel; icon: IconName }[];

export const portraitQuery = '(max-width: 960px)';
