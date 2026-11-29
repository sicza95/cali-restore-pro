import type { BinDocuments } from '../../vault/bin-store';
import { encodeRecoveryBody } from './bundle';
import { binManifestSchema, localBinChunkBytes } from './constants';
import type { BinRestoreSplit } from './restore-splits';
import { subtreeIds } from './subtree';

export function sealRestoreSplits(
  store: BinDocuments,
  splits: readonly BinRestoreSplit[],
  epochs: ReadonlyMap<string, number | null>,
) {
  return Promise.all(
    splits.map(async ({ entry, ancestorDeletionId, captured, pins, journals, documents, path }) => {
      const { deletionId, entity, coverage, sourceRevision, counts } = entry;
      const assetSizes = await Promise.all(pins.map((id) => store.assetBytes(id)));
      const bundle = await encodeRecoveryBody(
        {
          schema: binManifestSchema,
          deletionId,
          entity,
          roots: subtreeIds(captured),
          assets: pins,
          documents: [
            ...journals.map(({ surface, source, revision }) => ({
              key: `journal:${surface}:${source}`,
              version: revision,
            })),
            ...documents.map(({ kind, revision }) => ({ key: kind, version: revision })),
          ],
          coverage,
          sourceRevision,
          sourceEpoch: epochs.get(ancestorDeletionId) ?? null,
          counts,
        },
        { schema: 1, deletionId, entity, captured, journals, documents },
        assetSizes.reduce<number>((total, size) => total + (size ?? 0), 0),
        localBinChunkBytes,
      );
      const display = { name: captured.name, path };
      return {
        bundle,
        display,
        sealed: await store.seal(bundle, entry, display),
        ancestorDeletionId,
      };
    }),
  );
}
