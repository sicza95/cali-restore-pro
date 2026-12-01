import { remapEntityAssets } from '../projects/browser/assets';
import { encodeRecoveryBody } from '../projects/bin/bundle';
import type { BinDocumentCapture, BinJournalCapture } from '../projects/bin/capture';
import { canonical } from '../projects/bin/digest';
import { surfacesOf, subtreeIds } from '../projects/bin/subtree';
import type { BinEntityRef } from '../projects/bin/types';
import type { Alignment, PhotoPreparation, SourceFrame } from '../projects/planar-types';
import { remapSurfaceImages } from '../projects/surface-attachments';
import {
  journalHead,
  journalText,
  type HistoryEntry,
  type SurfaceJournal,
} from '../projects/surface-journal';
import type { Project, RestorationObject, Surface } from '../projects/types';
import { backupBinChunkBytes, type DecodedBackupBin } from './backup-bin';
import type { RestoredBin } from './backup-bin-store';
import type { BinDocuments } from './bin-store';
import { rebindTreatment } from './backup-documents';

export type CopyOptions = { name: string; createdBy: string | null };

/** One identity map for both live and deleted objects, surfaces and checkpoints. */
export function backupIdentities(copy?: CopyOptions) {
  const ids = new Map<string, string>();
  const id = (source: string) => {
    if (!copy) return source;
    let next = ids.get(source);
    if (!next) ids.set(source, (next = crypto.randomUUID()));
    return next;
  };
  const now = Date.now();
  const metadata = <T extends { id: string }>(entity: T): T =>
    copy
      ? { ...entity, id: id(entity.id), createdAt: now, updatedAt: now, createdBy: copy.createdBy }
      : entity;
  return { id, metadata, copy: !!copy };
}

export function backupGraphRemap(
  files: ReadonlyMap<string, string>,
  identities: ReturnType<typeof backupIdentities>,
) {
  const surface = (node: Surface) => {
    const next = identities.metadata(remapEntityAssets(remapSurfaceImages(node, files), files));
    if (identities.copy)
      next.checkpoints = next.checkpoints?.map((checkpoint) => ({
        ...checkpoint,
        id: identities.id(checkpoint.id),
      }));
    return next;
  };
  const object = (node: RestorationObject) => ({
    ...identities.metadata(remapEntityAssets(node, files)),
    surfaces: node.surfaces.map(surface),
  });
  return { object, surface };
}

export async function rebindBackupBin(
  store: BinDocuments,
  items: DecodedBackupBin[],
  project: Project,
  files: ReadonlyMap<string, string>,
  identities: ReturnType<typeof backupIdentities>,
  assetSizes: ReadonlyMap<string, number>,
  existing: ReadonlySet<string>,
  signal: AbortSignal,
): Promise<RestoredBin[]> {
  const { id } = identities;
  const { object, surface } = backupGraphRemap(files, identities);
  const file = (asset: string) => files.get(asset) ?? asset;
  const result: RestoredBin[] = [];
  for (const { entry, display, manifest, pins, body } of items) {
    signal.throwIfAborted();
    const source = entry.deletionId;
    const deletionId = identities.copy || existing.has(source) ? crypto.randomUUID() : source;
    const ref = body.entity;
    if (ref.kind === 'project' || 'objects' in body.captured) throw new Error('Invalid backup Bin');
    const parent = { projectId: project.id, objectId: id(ref.objectId) };
    const entity: BinEntityRef =
      ref.kind === 'object'
        ? { ...parent, kind: 'object' }
        : { ...parent, kind: 'surface', surfaceId: id(ref.surfaceId) };
    const captured = (
      'surfaces' in body.captured ? object(body.captured) : surface(body.captured)
    ) as typeof body.captured;
    const journals = await Promise.all(
      body.journals.map(async (journal) => {
        const before = surfacesOf(body.captured).find(({ id }) => id === journal.surface);
        const after = surfacesOf(captured).find((node) => node.id === id(journal.surface));
        return rebindJournal(journal, before, after, file, id);
      }),
    );
    const documents = body.documents.map((doc) =>
      rebindDocument(doc, body.entity.projectId, project.id, file, identities),
    );
    const bundle = await encodeRecoveryBody(
      {
        ...manifest,
        deletionId,
        entity,
        roots: subtreeIds(captured),
        assets: pins.map(file).sort(),
        documents: [
          ...journals.map(({ surface, source, revision }) => ({
            key: `journal:${surface}:${source}`,
            version: revision,
          })),
          ...documents.map(({ kind, revision }) => ({ key: kind, version: revision })),
        ],
      },
      { ...body, deletionId, entity, captured, journals, documents },
      pins.reduce((total, pin) => total + assetSizes.get(pin)!, 0),
      backupBinChunkBytes,
    );
    const sealed = await store.seal(
      bundle,
      {
        ...entry,
        deletionId,
        entity,
        organisationId: project.organisation ?? null,
        ...(deletionId !== source ? { operationId: crypto.randomUUID() } : {}),
      },
      display,
    );
    result.push({ sealed, sourceDeletionId: identities.copy ? deletionId : source });
  }
  return result;
}

function rebindDocument(
  doc: BinDocumentCapture,
  source: string,
  project: string,
  file: (id: string) => string,
  { id, copy }: ReturnType<typeof backupIdentities>,
): BinDocumentCapture {
  if (doc.scope !== 'subtree') throw new Error('Invalid backup Bin document');
  const assessment = (value: string) => (value === 'current' || value === '' ? value : id(value));
  if (doc.kind === 'report') {
    return {
      ...doc,
      rows: {
        excluded: doc.rows.excluded.map(id),
        surfaces: Object.fromEntries(
          Object.entries(doc.rows.surfaces).map(([surface, selection]) => [
            id(surface),
            {
              ...selection,
              version: assessment(selection.version),
              compare: assessment(selection.compare),
              references: selection.references.map(file),
            },
          ]),
        ),
      },
    };
  }
  return {
    ...doc,
    rows: {
      objects: doc.rows.objects.map((row) => ({
        ...row,
        id: id(row.id),
        surfaces: row.surfaces.map(id),
      })),
      extras: doc.rows.extras.map((row) => ({ ...row, object: id(row.object) })),
      phases: doc.rows.phases.map((row) => {
        const quantity = row.quantity;
        return {
          ...row,
          surface: row.surface ? id(row.surface) : '',
          ...(row.scopeSource === undefined ? {} : { scopeSource: file(row.scopeSource) }),
          ...(row.treatment
            ? { treatment: rebindTreatment(row.treatment, file, () => 0, id) }
            : {}),
          ...(row.assessment === undefined ? {} : { assessment: assessment(row.assessment) }),
          ...(quantity
            ? {
                quantity: {
                  ...quantity,
                  project: quantity.project === source ? project : quantity.project,
                  object: id(quantity.object),
                  surface: id(quantity.surface),
                  ...(quantity.assessment === undefined
                    ? {}
                    : { assessment: assessment(quantity.assessment) }),
                  ...(quantity.source === 'committed'
                    ? {
                        revision: quantity.revision.replace(
                          /^\d+\/([^/]+)(?=\/)/,
                          (_, photo: string) => `0/${file(photo)}`,
                        ),
                      }
                    : {}),
                },
              }
            : {}),
          ...(copy && row.measurement === 'ready' ? { measurement: 'stale' } : {}),
        };
      }),
    },
  };
}

async function rebindJournal(
  journal: BinJournalCapture,
  before: Surface | undefined,
  after: Surface | undefined,
  file: (id: string) => string,
  id: (id: string) => string,
): Promise<BinJournalCapture> {
  const text = JSON.parse(journal.text) as SurfaceJournal;
  if (
    text.version !== 1 ||
    !Array.isArray(text.past) ||
    !Array.isArray(text.future) ||
    !Array.isArray(text.drafts) ||
    typeof text.head !== 'string' ||
    typeof text.manual !== 'boolean'
  )
    throw new Error('Invalid backup Bin journal');
  const oldState = before?.assessments?.find(({ source }) => source.id === journal.source);
  const source = file(journal.source);
  const nextState = after?.assessments?.find((state) => state.source.id === source);
  const remap = <T extends { source: SourceFrame }>(value: T): T => ({
    ...value,
    source: { ...value.source, id: file(value.source.id) },
  });
  const context = <
    T extends { frame: PhotoPreparation; details: PhotoPreparation[]; alignments: Alignment[] },
  >(
    value: T,
  ): T => ({
    ...value,
    frame: remap(value.frame),
    details: value.details.map(remap),
    alignments: value.alignments.map(remap),
  });
  const history = (entry: HistoryEntry): HistoryEntry => {
    if ('photo' in entry)
      return {
        ...entry,
        photo: { before: context(entry.photo.before), after: context(entry.photo.after) },
      };
    if ('checkpoint' in entry)
      return {
        ...entry,
        checkpoint: {
          before: remap(context(entry.checkpoint.before)),
          after: remap(context(entry.checkpoint.after)),
        },
      };
    return entry;
  };
  // Bin decodes canonical JSON. Rebind a matching head while preserving an existing conflict.
  const head =
    text.head === (await journalHead(oldState))
      ? await journalHead(nextState && JSON.parse(canonical(nextState)))
      : text.head;
  return {
    ...journal,
    source,
    surface: id(journal.surface),
    text: journalText({
      ...text,
      head,
      past: text.past.map(history),
      future: text.future.map(history),
    }),
  };
}
