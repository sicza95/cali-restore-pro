import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, vi } from 'vitest';
import { importCode } from '../../vault/crypto';
import { binOutbox } from '../../vault/bin-outbox';
import { binDocuments } from '../../vault/bin-store';
import { revisionQueue } from '../../vault/revision-queue';
import { projectDocuments } from '../../vault/project-store';
import { connect, estimateTable, fileTable, reportTable, vaultTable } from '../../vault/store';
import type { LocalVault } from '../../vault/vault';
import { localProjects, newObject, newProject, newSurface } from '../projects';
import type { SavedProjectV2 } from '../types';
import { localBin } from './local-bin';
export const account = '11111111-1111-4111-8111-111111111111';
export const shared = '22222222-2222-4222-8222-222222222222';
export const own = '33333333-3333-4333-8333-333333333333';
export const t0 = 1_800_000_000_000;
let root: CryptoKey;
export let vault: LocalVault;
export let now = t0;
const signal = new AbortController().signal;

export async function raw<T>(table: string, run: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await connect();
  try {
    return await new Promise<T>((resolve) => {
      const request = run(db.transaction(table, 'readwrite').objectStore(table));
      request.onsuccess = () => resolve(request.result);
    });
  } finally {
    db.close();
  }
}
const file = (id: string, project: string) =>
  raw(fileTable, (store) =>
    store.put({ project, ready: true, started: 0, sourceBytes: 100, manifestBytes: 10 }, [
      account,
      id,
    ]),
  );
export const hasFile = async (id: string) =>
  (await raw(fileTable, (store) => store.get([account, id]))) !== undefined;

export const useLocalBinFixture = () =>
  beforeEach(async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    now = t0;
    root = await importCode('01'.repeat(32));
    await raw(vaultTable, (store) => store.put({ stamp: 'stamp' }, account));
    // A fresh instance per call, as after a reload: nothing is cached in memory.
    vault = {
      projects: () => projectDocuments(root, account, 'stamp', signal),
      estimates: () => projectDocuments(root, account, 'stamp', signal, estimateTable),
      reports: () => projectDocuments(root, account, 'stamp', signal, reportTable),
      bin: () => binDocuments(root, account, 'stamp', signal),
      binOutbox: () => binOutbox(account, 'stamp', signal),
      revisions: () => revisionQueue(root, account, () => 'stamp', signal),
    } as unknown as LocalVault;
  });
export const bin = () => localBin(vault, account, () => now);

/** Object A: North (shared photo) and South (own photo); object B: Panel (shared photo too). */
export async function seeded(): Promise<SavedProjectV2> {
  const value = newProject('Chapel', null, null, 'EUR', undefined, account);
  const a = {
    ...newObject('Altar', undefined, account),
    surfaces: [newSurface('North', account), newSurface('South', account)],
  };
  const b = newObject('Door', 'Panel', account);
  a.surfaces[0]!.images.push({ id: shared, role: 'mapping' });
  a.surfaces[1]!.images.push({ id: own, role: 'mapping' });
  b.surfaces[0]!.images.push({ id: shared, role: 'reference' });
  value.objects.push(a, b);
  await file(shared, value.id);
  await file(own, value.id);
  return localProjects(vault).save(value);
}
export const projects = () => localProjects(vault).list();

export function advanceClock(ms: number) {
  now += ms;
}
