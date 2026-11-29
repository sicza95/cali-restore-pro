import { defineCopy } from '../../platform/i18n/define';

export const bulkCopy = defineCopy({
  en: {
    checkbox: (name: string) => 'Select ' + name,
    selected: (count: number) => count + ' selected',
    selectAll: 'Select all matching',
    clear: 'Clear selection',
    selection: 'Selected entries',
    matching: 'Matching entries',
    projects: 'Projects',
    emptyBin: 'Empty Bin',
    restoreTitle: 'Restore selected items?',
    purgeTitle: 'Permanently delete selected items?',
    unconfirmed: 'The result is unconfirmed. Retry to check whether it completed.',
    organisation: 'Entire organisation Bin',
    organisationHelp: 'Includes entries hidden by Find and entries belonging to deleted projects.',
    onDeviceFirst:
      'Resolve the items kept on this device before permanently deleting the hosted project.',
    restoreHelp:
      'A deleted project or object needed to hold selected items comes back with those items. Its other contents stay in the Bin unless you also select the project or object, or an older project entry comes back whole.',
    purgeHelp: 'Selected entries and any entries removed with them are listed below.',
    checking: 'Checking what can be changed…',
    affected: (count: number) =>
      count === 1 ? '1 entry will be affected.' : count + ' entries will be affected.',
    included: 'Included with this project or required for restore',
    blocked: 'Blocked before starting',
    cancel: 'Cancel remaining work',
    retry: 'Retry failed work',
    finished: (done: number, total: number) => done + ' of ' + total + ' groups finished',
    outcomes: (ok: number, failed: number, skipped: number) =>
      ok + ' succeeded, ' + failed + ' failed, ' + skipped + ' skipped',
    group: (name: string, count: number) =>
      name + ' · ' + count + (count === 1 ? ' entry' : ' entries'),
    status: {
      waiting: 'Waiting',
      running: 'In progress',
      succeeded: 'Succeeded',
      failed: 'Failed',
      skipped: 'Skipped',
    },
    cancelled: 'Cancelled before starting',
    result: 'Results',
  },
  hu: {
    checkbox: (name: string) => name + ' kijelölése',
    selected: (count: number) => count + ' kijelölve',
    selectAll: 'Minden találat kijelölése',
    clear: 'Kijelölés törlése',
    selection: 'Kijelölt elemek',
    matching: 'A keresés találatai',
    projects: 'Projektek',
    emptyBin: 'Lomtár ürítése',
    restoreTitle: 'Visszaállítod a kijelölt elemeket?',
    purgeTitle: 'Végleg törlöd a kijelölt elemeket?',
    unconfirmed:
      'A művelet eredménye bizonytalan. Próbáld újra annak ellenőrzéséhez, hogy sikerült-e.',
    organisation: 'A teljes szervezeti lomtár',
    organisationHelp:
      'A keresésben nem látható és a törölt projektekhez tartozó elemekre is vonatkozik.',
    onDeviceFirst:
      'A szerveres projekt végleges törlése előtt rendezd az ezen az eszközön megőrzött elemeket.',
    restoreHelp:
      'A kijelölt elemekkel együtt az őket tartalmazó törölt projekt vagy objektum is visszaáll. A többi tartalma a lomtárban marad, kivéve, ha a projektet vagy az objektumot is kijelölöd, illetve ha egy régebbi projektbejegyzés áll vissza a teljes tartalmával együtt.',
    purgeHelp: 'Alább láthatók a kijelölt és a velük együtt törölt elemek.',
    checking: 'A módosítható elemek ellenőrzése…',
    affected: (count: number) => count + ' elemet érint a művelet.',
    included: 'A projekttel együtt érintett vagy a visszaállításhoz szükséges elem',
    blocked: 'Indítás előtt észlelt akadályok',
    cancel: 'Hátralévő műveletek leállítása',
    retry: 'Sikertelen műveletek újrapróbálása',
    finished: (done: number, total: number) => done + ' / ' + total + ' csoport befejezve',
    outcomes: (ok: number, failed: number, skipped: number) =>
      ok + ' sikeres, ' + failed + ' sikertelen, ' + skipped + ' kihagyva',
    group: (name: string, count: number) => name + ' · ' + count + ' elem',
    status: {
      waiting: 'Várakozik',
      running: 'Folyamatban',
      succeeded: 'Sikeres',
      failed: 'Sikertelen',
      skipped: 'Kihagyva',
    },
    cancelled: 'Indítás előtt leállítva',
    result: 'Eredmények',
  },
});
