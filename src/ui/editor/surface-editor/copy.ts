import { defineCopy } from '../../../platform/i18n/define';
import type { SurfaceEditorMode, SurfaceEditorPanel } from './types';

export type SurfaceEditorCopy = {
  editor: string;
  openEditor: string;
  menu: string;
  closeMenu: string;
  modes: string;
  panels: string;
  mode: Record<SurfaceEditorMode, string>;
  panel: Record<SurfaceEditorPanel, string>;
  back: string;
  surfaces: string;
  settings: string;
  settingsUnavailable: string;
  zoom: string;
  zoomIn: string;
  zoomOut: string;
  fit: string;
  uploadImage: string;
  uploadImageHelp: string;
  modeUnavailable: string;
};

export const surfaceEditorCopy = defineCopy<SurfaceEditorCopy>({
  en: {
    editor: 'Surface editor',
    openEditor: 'Open editor',
    menu: 'Menu',
    closeMenu: 'Close menu',
    modes: 'Editor modes',
    panels: 'Editor panels',
    mode: {
      image: 'Image',
      crop: 'Crop/Rectify',
      measure: 'Measure',
      brush: 'Brush/Eraser',
      pen: 'Pen/Shape',
    },
    panel: { layers: 'Layers', history: 'History' },
    back: 'Back to surface',
    surfaces: 'Surfaces',
    settings: 'Surface settings',
    settingsUnavailable: 'Surface settings are coming to the editor.',
    zoom: 'Canvas zoom',
    zoomIn: 'Zoom in',
    zoomOut: 'Zoom out',
    fit: 'Fit to view',
    uploadImage: 'Upload a mapping image',
    uploadImageHelp: 'Add a mapping image to start editing this surface.',
    modeUnavailable: 'This mode is coming to the surface editor.',
  },
  hu: {
    editor: 'Felületszerkesztő',
    openEditor: 'Szerkesztő megnyitása',
    menu: 'Menü',
    closeMenu: 'Menü bezárása',
    modes: 'Szerkesztési módok',
    panels: 'Szerkesztőpanelek',
    mode: {
      image: 'Kép',
      crop: 'Vágás/Korrekció',
      measure: 'Mérés',
      brush: 'Ecset/Radír',
      pen: 'Toll/Alakzat',
    },
    panel: { layers: 'Rétegek', history: 'Előzmények' },
    back: 'Vissza a felülethez',
    surfaces: 'Felületek',
    settings: 'Felületbeállítások',
    settingsUnavailable: 'A felületbeállítások később kerülnek a szerkesztőbe.',
    zoom: 'Vászon nagyítása',
    zoomIn: 'Nagyítás',
    zoomOut: 'Kicsinyítés',
    fit: 'Nézethez igazítás',
    uploadImage: 'Térképezési kép feltöltése',
    uploadImageHelp: 'A felület szerkesztéséhez adjon hozzá egy térképezési képet.',
    modeUnavailable: 'Ez a mód később kerül a felületszerkesztőbe.',
  },
});
