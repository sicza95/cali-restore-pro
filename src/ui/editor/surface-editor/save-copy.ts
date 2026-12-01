import { saveLabels } from '../../controls/save-status/constants';
import { defineCopy } from '../../../platform/i18n/define';
import type { Language } from '../../../platform/i18n/language';

const labels = defineCopy({
  en: saveLabels,
  hu: {
    saved: { label: 'Mentve ezen az eszközön', compact: 'Mentve' },
    saving: { label: 'Mentés ezen az eszközön…', compact: 'Mentés…' },
    synced: { label: 'Szinkronizálva a szerverrel', compact: 'Szinkronizálva' },
    offline: { label: 'Offline · mentve ezen az eszközön', compact: 'Offline · mentve' },
    draft: { label: 'Vázlat mentve ezen az eszközön', compact: 'Vázlat mentve' },
    error: { label: 'A mentés nem sikerült', compact: 'A mentés nem sikerült' },
  },
});

export const editorSaveLabels = (language: Language) => labels[language];
