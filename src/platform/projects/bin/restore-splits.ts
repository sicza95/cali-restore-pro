import type { RestorationObjectV2 } from '../types';
import type { BinRecoveryBody } from './capture';
import { coverageOf } from './coverage';
import { documentRows } from './split-documents';
import { subtreeAssetIds, subtreeCounts, surfacesOf, type BinEntity } from './subtree';
import type { BinEntry, BinEntityRef } from './types';

export type BinRestoreSplit = {
  entry: BinEntry;
  ancestorDeletionId: string;
  captured: BinEntity;
  pins: string[];
  journals: BinRecoveryBody['journals'];
  documents: BinRecoveryBody['documents'];
  path: string[];
};

export function canSplit(entry: BinEntry) {
  return !entry.coverage.legacy && entry.coverage.included.includes('graph');
}

// UUIDv8 from FNV-1a-128 of the UTF-8 JSON tuple, stable across re-planning the same operation.
function splitId(operationId: string, ancestorId: string, id: string) {
  let hash = 0x6c62272e07bb014262b821756295c58dn;
  for (const byte of new TextEncoder().encode(JSON.stringify([operationId, ancestorId, id])))
    hash = BigInt.asUintN(128, (hash ^ BigInt(byte)) * 0x1000000000000000000013bn);
  const hex = hash.toString(16).padStart(32, '0');
  const variant = ((Number.parseInt(hex[16]!, 16) & 3) | 8).toString(16);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    '8' + hex.slice(13, 16),
    variant + hex.slice(17, 20),
    hex.slice(20),
  ].join('-');
}

export function partitionAncestor(
  original: BinEntity,
  ancestor: BinEntry,
  options: {
    operationId: string;
    splits: BinRestoreSplit[];
    covers: Set<string>;
    keptObjects: ReadonlySet<string>;
    body?: BinRecoveryBody;
    path: readonly string[];
  },
): BinEntity {
  const { projectId } = ancestor.entity;
  const { operationId, splits, covers, keptObjects, body, path } = options;
  const split = (captured: BinEntity, entity: BinEntityRef, path: string[]) => {
    const surfaceIds = new Set(surfacesOf(captured).map(({ id }) => id));
    splits.push({
      entry: {
        deletionId: splitId(operationId, ancestor.deletionId, captured.id),
        entity,
        scope: ancestor.scope,
        organisationId: ancestor.organisationId,
        deletedAt: ancestor.deletedAt,
        deletedBy: ancestor.deletedBy,
        recoverUntil: ancestor.recoverUntil,
        sourceRevision: ancestor.sourceRevision,
        operationId,
        state: 'retained',
        version: 1,
        provisional: false,
        pending: null,
        manifest: null,
        counts: subtreeCounts(captured),
        coverage: coverageOf(entity.kind, ancestor.coverage.included),
      },
      ancestorDeletionId: ancestor.deletionId,
      captured,
      pins: subtreeAssetIds(captured),
      journals: body?.journals.filter(({ surface }) => surfaceIds.has(surface)) ?? [],
      documents: body?.documents.map((doc) => documentRows(doc, captured)) ?? [],
      path,
    });
  };
  const shell = (object: RestorationObjectV2, path: string[]): RestorationObjectV2 => {
    for (const surface of object.surfaces)
      split(
        surface,
        { kind: 'surface', projectId, objectId: object.id, surfaceId: surface.id },
        path,
      );
    if (object.surfaces.length && object.cover) covers.add(object.id);
    return { ...object, surfaces: [] };
  };
  if ('objects' in original) {
    const objects = [];
    for (const object of original.objects as RestorationObjectV2[]) {
      if (keptObjects.has(object.id)) objects.push(shell(object, [original.name, object.name]));
      else split(object, { kind: 'object', projectId, objectId: object.id }, [original.name]);
    }
    if (original.cover) covers.add(original.id);
    return { ...original, objects };
  }
  if ('surfaces' in original) return shell(original, [...path, original.name]);
  return original;
}
