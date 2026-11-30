import { defineCopy } from '../../../../platform/i18n/define';

export const layersCopy = defineCopy({
  en: {
    layers: 'Layers',
    add: 'Add layer',
    layer: 'Layer',
    purpose: 'Purpose',
    condition: 'Condition',
    treatment: 'Treatment',
    workPhase: 'Work phase',
    newPhase: 'New work phase',
    phaseName: 'Work phase name',
    folderName: 'Folder name',
    coverage: 'Coverage',
    area: 'Area',
    applies: 'Apply master mask',
    lock: 'Lock layer',
    clearLayer: 'Clear mask',
    showChildren: 'Show folder contents',
    saveFailed: 'Layer changes could not be saved.',
  },
  hu: {
    layers: 'Rétegek',
    add: 'Réteg hozzáadása',
    layer: 'Réteg',
    purpose: 'Cél',
    condition: 'Állapot',
    treatment: 'Kezelés',
    workPhase: 'Munkafázis',
    newPhase: 'Új munkafázis',
    phaseName: 'Munkafázis neve',
    folderName: 'Mappa neve',
    coverage: 'Lefedettség',
    area: 'Terület',
    applies: 'Fő maszk alkalmazása',
    lock: 'Réteg zárolása',
    clearLayer: 'Maszk törlése',
    showChildren: 'Mappa tartalmának megjelenítése',
    saveFailed: 'A réteg módosításait nem sikerült menteni.',
  },
});

export type LayersCopy = (typeof layersCopy)['en'];
