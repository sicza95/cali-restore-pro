import type { LocalVault } from '../../vault/vault';
import type { SurfaceJournal } from '../surface-journal';

/** Only claim assets absent from the committed graph and the device's saved working documents. */
export async function exclusiveTrashAssets(
  vault: LocalVault,
  project: string,
  assets: readonly string[],
  live: ReadonlySet<string>,
): Promise<string[]> {
  const candidates = new Set(assets.filter((id) => !live.has(id)));
  if (!candidates.size) return [];

  // This also catches IDs embedded in issued document records and journal history.
  function retainReferences(value: unknown) {
    if (typeof value === 'string') {
      for (const id of value.matchAll(/[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}/gi))
        candidates.delete(id[0].toLowerCase());
    } else if (value && typeof value === 'object') {
      for (const [key, child] of Object.entries(value)) {
        candidates.delete(key);
        retainReferences(child);
      }
    }
  }

  try {
    const projects = vault.projects();
    const [refs, estimate, report, recipientReports] = await Promise.all([
      projects.journalRefs(project),
      vault.estimates().changed(project, 0),
      vault.reports().changed(project, 0),
      vault.recipientReports().list(project),
    ]);
    for (const doc of [estimate, report, ...recipientReports]) {
      if (!doc) continue;
      const value = JSON.parse(doc.text);
      if (value?.schema !== 1) return [];
      retainReferences(value);
    }
    for (const ref of refs) {
      const row = await projects.readJournal(ref);
      if (!row) return [];
      const journal = JSON.parse(row.text) as SurfaceJournal;
      if (
        journal?.version !== 1 ||
        !Array.isArray(journal.drafts) ||
        !Array.isArray(journal.past) ||
        !Array.isArray(journal.future)
      )
        return [];
      // Deletion writes empty journal rows as revision guards, even for untouched photos.
      if (journal.head || journal.drafts.length || journal.past.length || journal.future.length)
        candidates.delete(ref.source);
      retainReferences(journal);
    }
    return [...candidates];
  } catch {
    // A class we could not read could reference any of the candidate assets.
    return [];
  }
}
