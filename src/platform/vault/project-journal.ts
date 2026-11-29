import type { Envelope } from './crypto';
import { assertID } from './file-format';
import { journalTable } from './store';

export type JournalRef = { project: string; surface: string; source: string };
export type JournalWrite = { ref: JournalRef; expected: number; text: string };
export type JournalRow = { revision: number; envelope: Envelope };
type PreparedJournal = { key: string[]; expected: number; row: JournalRow };

export function journalKey(account: string, { project, surface, source }: JournalRef) {
  [project, surface, source].forEach(assertID);
  return [account, project, surface, source];
}

export const journalPurpose = ({ project, surface, source }: JournalRef, revision: number) =>
  `surface-journal:${project}:${surface}:${source}:${revision}` as const;

export function putJournal(
  projectStore: IDBObjectStore,
  prepared: readonly PreparedJournal[],
  finish: () => void,
  abort: () => void,
) {
  const [next, ...rest] = prepared;
  if (!next) return finish();
  const store = projectStore.transaction.objectStore(journalTable);
  const request = store.get(next.key);
  request.onsuccess = () => {
    if (((request.result as JournalRow | undefined)?.revision ?? 0) !== next.expected)
      return abort();
    store.put(next.row, next.key);
    putJournal(projectStore, rest, finish, abort);
  };
}
