import { defineCopy } from '../../platform/i18n/define';

export const backupCopy = defineCopy({
  en: {
    export: 'Export backup',
    prepare: 'Prepare backup',
    download: 'Download backup',
    import: 'Import backup',
    file: 'Backup file',
    restore: 'Restore as a local copy',
    exportFailed:
      'Backup could not be prepared. Check that all originals are available on this device and the backup fits within 512 MiB.',
    importFailed:
      'Restore failed. Try an intact backup file up to 512 MiB, and make sure this device has enough storage.',
    cancelled: 'Backup operation cancelled.',
    includeBin: 'Include Bin',
    binHint: 'Local Bin items keep their original recovery deadlines.',
    expiredBin: (count: number) =>
      count === 1 ? 'Skipped 1 expired Bin item.' : `Skipped ${count} expired Bin items.`,
    openProject: 'Open restored project',
  },
  hu: {
    export: 'Biztonsági mentés exportálása',
    prepare: 'Mentés előkészítése',
    download: 'Mentés letöltése',
    import: 'Biztonsági mentés importálása',
    file: 'Biztonsági mentés fájlja',
    restore: 'Visszaállítás helyi másolatként',
    exportFailed:
      'Nem sikerült előkészíteni a mentést. Ellenőrizze, hogy minden eredeti fájl elérhető-e ezen az eszközön, és a mentés legfeljebb 512 MiB méretű-e.',
    importFailed:
      'A visszaállítás sikertelen. Használjon sértetlen, legfeljebb 512 MiB-os mentést, és ellenőrizze a szabad tárhelyet.',
    cancelled: 'A biztonsági mentési művelet megszakadt.',
    includeBin: 'Lomtár belefoglalása',
    binHint: 'A helyi lomtárelemek megőrzik eredeti visszaállítási határidejüket.',
    expiredBin: (count: number) => `${count} lejárt lomtárelem kimaradt.`,
    openProject: 'Visszaállított projekt megnyitása',
  },
});
