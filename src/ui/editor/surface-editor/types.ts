import type { JSX } from 'solid-js';
import type { Language } from '../../../platform/i18n/language';
import type { SaveState } from '../../controls/save-status/types';
import type { SurfaceEditorCopy } from './copy';

/** CSS pixels covered at each edge of the full-viewport canvas. */
export type Insets = { top: number; right: number; bottom: number; left: number };

export type SurfaceEditorMode = 'image' | 'crop' | 'measure' | 'brush' | 'pen';
export type SurfaceEditorPanel = 'layers' | 'history';

export type SurfaceEditorDrawer = {
  backHref: string;
  backLabel: string;
  surfaces: readonly { id: string; name: string }[];
  currentId: string;
  onSelect: (id: string) => void;
  onBack?: () => void;
};

export type SurfaceEditorZoom = {
  percent: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFit: () => void;
  onValue?: (percent: number) => void;
  original?: { active: boolean; toggle: () => void };
  rotate?: () => void;
  pan?: { active: boolean; toggle: () => void };
};

export type SurfaceEditorProps = {
  language: Language;
  copy?: SurfaceEditorCopy;
  mode: SurfaceEditorMode;
  onMode: (mode: SurfaceEditorMode) => void;
  enabledModes: readonly SurfaceEditorMode[];
  undo: { label: string; disabled: boolean; onUndo: () => void };
  redo: { label: string; disabled: boolean; onRedo: () => void };
  panel: SurfaceEditorPanel | undefined;
  onPanel: (panel: SurfaceEditorPanel | undefined) => void;
  layersPanel: JSX.Element;
  historyPanel: JSX.Element;
  imagePanel?: () => JSX.Element;
  emptyImage?: boolean;
  saveState: SaveState;
  drawerOpen: boolean;
  onDrawer: (open: boolean) => void;
  drawer: SurfaceEditorDrawer;
  zoom: SurfaceEditorZoom;
  canvas: JSX.Element;
  contextualBar?: JSX.Element;
  bottomPanel?: JSX.Element;
  onInsets: (insets: Insets) => void;
  /** Mode tools floating at the left edge, such as Brush and Eraser. */
  leftRail?: JSX.Element;
  /** Empty states and notices in the visible area over the canvas. */
  children?: JSX.Element;
};
