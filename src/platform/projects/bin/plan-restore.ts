import { upgradeProject } from '../projects';
import type { ProjectV2, RestorationObjectV2, SavedProject } from '../types';
import type { BinRecoveryBody } from './capture';
import { BinError } from './errors';
import { applyGraphEdits, type BinGraphEdit } from './graph';
import type { BinCommandContext } from './plan-trash';
import { requireCapability } from './policy';
import { canSplit, partitionAncestor, type BinRestoreSplit } from './restore-splits';
import { transition } from './states';
import { entityId, findEntity, subtreeAssetIds, subtreeIds, type BinEntity } from './subtree';
import type { BinEntry, BinOperation } from './types';

export type BinRestoreInput = {
  project: SavedProject | null;
  entry: BinEntry;
  catalog: readonly BinEntry[];
  payloads: ReadonlyMap<string, BinEntity>;
  bodies?: ReadonlyMap<string, BinRecoveryBody>;
  paths?: ReadonlyMap<string, readonly string[]>;
  destinationObjectId?: string;
  unarchive?: readonly string[];
};

export type BinRestorePlan = {
  /** Required ancestors first, followed by the entries restored into them. */
  group: BinEntry[];
  transitions: BinEntry[];
  edits: BinGraphEdit[];
  /** Payloads with required ancestors reduced to their shells. */
  payloads: ReadonlyMap<string, BinEntity>;
  splits: BinRestoreSplit[];
  pins: string[];
  operation: BinOperation;
};

export function planRestore(input: BinRestoreInput, context: BinCommandContext): BinRestorePlan {
  return planRestoreGroup(input, [input.entry], context);
}

/** Plan the whole command together so an explicitly selected ancestor retains its subtree. */
export function planRestoreGroup(
  input: Omit<BinRestoreInput, 'entry'>,
  targets: readonly BinEntry[],
  context: BinCommandContext,
): BinRestorePlan {
  const first = targets[0];
  if (!first) throw new BinError('not_retained');
  const { now, operationId } = context;
  const selected = new Set(targets.map(({ deletionId }) => deletionId));
  const group: BinEntry[] = [];
  const edits: BinGraphEdit[] = [];
  const splits: BinRestoreSplit[] = [];
  const payloads = new Map<string, BinEntity>();
  const ids = new Set(input.project ? subtreeIds(upgradeProject(input.project)) : []);
  const restoreUnarchive = new Set(input.unarchive);
  const covers = new Set<string>();
  const projectId = first.entity.projectId;

  const retainedFor = (kind: 'project' | 'object', id: string) =>
    input.catalog.find(
      ({ state, entity }) =>
        state === 'retained' && entity.kind === kind && entityId(entity) === id,
    );

  const take = (row: BinEntry, dependency = false) => {
    requireCapability(row, context.actor, 'restore', now);
    const original = input.payloads.get(row.deletionId);
    if (!original) throw new BinError('incomplete_recovery', { deletionId: row.deletionId });
    const collision = subtreeIds(original).find((id) => ids.has(id));
    if (collision) throw new BinError('identity_collision', { id: collision });
    const payload =
      dependency && canSplit(row) && !selected.has(row.deletionId)
        ? partitionAncestor(original, row, {
            operationId,
            splits,
            covers,
            keptObjects,
            body: input.bodies?.get(row.deletionId),
            path: input.paths?.get(row.deletionId) ?? [],
          })
        : original;
    payloads.set(row.deletionId, payload);
    for (const id of subtreeIds(payload)) ids.add(id);
    group.push(row);
    return payload;
  };

  const destination = (node: { id: string; archived?: boolean }) => {
    if (
      !node.archived ||
      edits.some((edit) => edit.op === 'unarchive' && edit.entityId === node.id)
    )
      return;
    if (!restoreUnarchive.has(node.id)) throw new BinError('archived_destination', { id: node.id });
    edits.push({ op: 'unarchive', entityId: node.id });
  };

  const whole = targets.find(({ entity }) => entity.kind === 'project');
  const ancestor = whole ?? retainedFor('project', projectId);
  const projectPayload = ancestor && input.payloads.get(ancestor.deletionId);
  const originalObjects = new Set(
    projectPayload && 'objects' in projectPayload ? projectPayload.objects.map(({ id }) => id) : [],
  );
  const keptObjects = new Set<string>();
  for (const { entity } of targets) {
    if (entity.kind !== 'surface') continue;
    if (originalObjects.has(entity.objectId)) keptObjects.add(entity.objectId);
    else if (input.destinationObjectId && !retainedFor('object', entity.objectId))
      keptObjects.add(input.destinationObjectId);
  }

  let project: ProjectV2;
  if (input.project) {
    if (whole) throw new BinError('identity_collision', { id: projectId });
    project = upgradeProject(input.project);
  } else {
    if (!ancestor) throw new BinError('project_purged', { projectId });
    project = take(ancestor, !whole) as ProjectV2;
    edits.push({ op: 'restore-project', projectId, deletionId: ancestor.deletionId });
  }

  const objects = new Map(project.objects.map((object) => [object.id, object]));
  const insertObject = (row: BinEntry, dependency = false) => {
    const object = take(row, dependency) as RestorationObjectV2;
    objects.set(object.id, object);
    edits.push({ op: 'insert-object', objectId: object.id, deletionId: row.deletionId });
    return object;
  };

  if (targets.some(({ entity }) => entity.kind !== 'project')) destination(project);
  for (const row of targets) if (row.entity.kind === 'object') insertObject(row);
  for (const row of targets) {
    const ref = row.entity;
    if (ref.kind !== 'surface') continue;
    let object = objects.get(ref.objectId);
    if (!object) {
      const parent = retainedFor('object', ref.objectId);
      if (parent) object = insertObject(parent, true);
      else if (input.destinationObjectId) object = objects.get(input.destinationObjectId);
    }
    if (!object) throw new BinError('missing_parent', { objectId: ref.objectId });
    destination(object);
    take(row);
    edits.push({
      op: 'insert-surface',
      objectId: object.id,
      surfaceId: ref.surfaceId,
      deletionId: row.deletionId,
    });
  }

  for (const entityId of covers) edits.push({ op: 'clear-orphaned-cover', entityId });
  const pins = new Set<string>();
  const next = edits.some(({ op }) => op !== 'restore-project')
    ? applyGraphEdits({ ...project, revision: 0 }, edits, payloads, now)
    : project;
  for (const split of splits) {
    const collision = subtreeIds(split.captured).find((id) => ids.has(id));
    if (collision) throw new BinError('identity_collision', { id: collision });
  }
  for (const row of group) {
    const edit = edits.find(
      (edit) => edit.op === 'insert-surface' && edit.deletionId === row.deletionId,
    );
    const ref =
      row.entity.kind === 'surface' && edit?.op === 'insert-surface'
        ? { ...row.entity, objectId: edit.objectId }
        : row.entity;
    for (const id of subtreeAssetIds(findEntity(next, ref)!)) pins.add(id);
  }
  return {
    group,
    transitions: group.map((row) => transition(row, 'restore', now)),
    edits,
    payloads,
    splits,
    pins: [...pins].sort(),
    operation: {
      operationId,
      intent: 'restore',
      projectId,
      deletionIds: group.map(({ deletionId }) => deletionId),
      expectedHead: {
        revision: input.project?.revision ?? first.sourceRevision,
        epoch: context.epoch,
      },
      expectedVersions: Object.fromEntries(group.map((row) => [row.deletionId, row.version])),
    },
  };
}
