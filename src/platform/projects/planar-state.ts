import { assertDimensions } from '../images/types';
import { alignmentDomain, fitDetail } from './planar-alignment';
import {
  assertCalibrationInput,
  migrateCalibrationInput,
  resolveCalibration,
} from './planar-calibration';
import { assertMask } from './planar-mask';
import { validLayerPurpose } from './layer-purpose';
import {
  defaultPreparation,
  migratePhotoPreparations,
  preparationMatrix,
  samePreparation,
} from './planar-preparation';
import { migratePreparation } from './planar-preparation-legacy';
import { assertBounds, assertTransform, inverse } from './planar-transform';
import type {
  AlignmentInput,
  PhotoPreparation,
  PlanarSurface,
  SavedPreparation,
  SourceFrame,
  StoredCalibrationInput,
} from './planar-types';

export function sameSource(a: SourceFrame, b: SourceFrame) {
  return (
    a.id === b.id &&
    a.width === b.width &&
    a.height === b.height &&
    a.embeddedPreview === b.embeddedPreview
  );
}

export const photoFrame = (source: SourceFrame): PhotoPreparation => ({
  source,
  input: defaultPreparation(source),
  revision: 0,
});

export function newPlanarSurface(source: SourceFrame): PlanarSurface {
  return {
    version: 1,
    revision: 0,
    source,
    frame: photoFrame(source),
    layers: [],
    categories: [],
    details: [],
    alignments: [],
  };
}

export function preparePhoto(
  state: PlanarSurface,
  source: SourceFrame,
  input: SavedPreparation,
): PlanarSurface {
  preparationMatrix(source, input);
  const main = source.id === state.source.id;
  const previous = main
    ? state.frame
    : state.details.find((entry) => entry.source.id === source.id);
  if (previous && !sameSource(previous.source, source)) throw new Error('Photo frame changed');
  const prepared = migratePreparation(input);
  if (previous && samePreparation(previous.input, prepared)) return state;
  const frame = { source, input: prepared, revision: state.revision + 1 };
  return migratePhotoPreparations(
    main
      ? { ...state, revision: frame.revision, frame }
      : {
          ...state,
          revision: frame.revision,
          details: [...state.details.filter((entry) => entry.source.id !== source.id), frame],
        },
  );
}

export function calibrate(state: PlanarSurface, input: StoredCalibrationInput): PlanarSurface {
  const resolved = resolveCalibration(state.frame, input);
  const revision = state.revision + 1;
  return {
    ...migratePhotoPreparations(state),
    revision,
    calibration: resolved
      ? { input: migrateCalibrationInput(input), revision, frameRevision: state.frame.revision }
      : undefined,
  };
}

export function acceptDetail(
  state: PlanarSurface,
  source: SourceFrame,
  input: AlignmentInput,
): PlanarSurface {
  if (source.id === state.source.id) throw new Error('The reference cannot be aligned to itself');
  const detail = state.details.find((entry) => entry.source.id === source.id) ?? photoFrame(source);
  if (!sameSource(source, detail.source)) throw new Error('Photo frame changed');
  const alignment = {
    source,
    input,
    canonical: fitDetail(state, input, detail),
    frameRevision: state.frame.revision,
    preparationRevision: detail.revision,
  };
  if (alignment.canonical && input.method !== 'reference')
    assertTransform(alignment.canonical, alignmentDomain(detail, input.usable));
  return {
    ...migratePhotoPreparations(state),
    revision: state.revision + 1,
    alignments: [...state.alignments.filter((entry) => entry.source.id !== source.id), alignment],
  };
}

export function categoryMembership(state: PlanarSurface) {
  const ids = new Set([...state.layers, ...state.categories].map((row) => row.id));
  if (ids.size !== state.layers.length + state.categories.length || ids.has(''))
    throw new Error('Invalid mask tree');
  const parents = new Map(state.categories.map((category) => [category.id, category.parent]));
  return new Map(
    [...state.categories, ...state.layers].map((row) => {
      const ancestors = new Set<string>();
      for (let parent = row.parent; parent !== undefined; parent = parents.get(parent)) {
        if (parent === row.id || ancestors.has(parent) || !parents.has(parent))
          throw new Error('Invalid mask tree');
        ancestors.add(parent);
      }
      return [row.id, ancestors];
    }),
  );
}

export function assertPlanarState(state: PlanarSurface) {
  const revision = (value: number) =>
    Number.isSafeInteger(value) && value >= 0 && value <= state.revision;
  const source = (item: SourceFrame) => {
    if (!item.id || typeof item.embeddedPreview !== 'boolean')
      throw new Error('Invalid photo source');
    assertDimensions(item.width, item.height);
  };
  if (
    state.version !== 1 ||
    !revision(state.revision) ||
    !sameSource(state.frame.source, state.source)
  )
    throw new Error('Invalid planar surface');
  if (
    state.layers.length + state.categories.length > 128 ||
    state.details.length > 128 ||
    state.alignments.length > 128
  )
    throw new Error('Planar surface exceeds document budget');
  const photos = new Map<string, PhotoPreparation>();
  for (const frame of [state.frame, ...state.details]) {
    source(frame.source);
    if (photos.has(frame.source.id) || !revision(frame.revision))
      throw new Error('Invalid photo revision');
    photos.set(frame.source.id, frame);
    preparationMatrix(frame.source, frame.input);
  }
  if (state.calibration) {
    if (!revision(state.calibration.revision) || !revision(state.calibration.frameRevision))
      throw new Error('Invalid calibration revision');
    if (state.calibration.frameRevision === state.frame.revision)
      resolveCalibration(state.frame, state.calibration.input);
    else assertCalibrationInput(state.calibration.input);
  }
  const accepted = new Set<string>();
  for (const alignment of state.alignments) {
    source(alignment.source);
    if (
      alignment.source.id === state.source.id ||
      accepted.has(alignment.source.id) ||
      !revision(alignment.frameRevision) ||
      !revision(alignment.preparationRevision)
    )
      throw new Error('Invalid alignment revision');
    accepted.add(alignment.source.id);
    const detail = photos.get(alignment.source.id) ?? photoFrame(alignment.source);
    if (!sameSource(detail.source, alignment.source)) throw new Error('Alignment source changed');
    if (alignment.input.method !== 'reference') {
      assertBounds(alignment.input.usable, alignment.source);
      if (!alignment.canonical) throw new Error('Missing canonical alignment');
      if (alignment.preparationRevision === detail.revision)
        assertTransform(alignment.canonical, alignmentDomain(detail, alignment.input.usable));
      else {
        if (!Array.isArray(alignment.canonical) || alignment.canonical.length !== 9)
          throw new Error('Invalid transform');
        inverse(alignment.canonical);
      }
    } else if (alignment.canonical) throw new Error('Reference-only mapping');
  }
  categoryMembership(state);
  if (state.master) assertMask(state.master);
  for (const layer of state.layers) {
    if ((layer.kind !== 'damage' && layer.kind !== 'phase') || !validLayerPurpose(layer))
      throw new Error('Invalid mask layer role');
    assertMask(layer.mask);
  }
}

export function replaceMasks(
  state: PlanarSurface,
  masks: Pick<PlanarSurface, 'master' | 'layers' | 'categories'>,
) {
  const next = { ...migratePhotoPreparations(state), ...masks, revision: state.revision + 1 };
  assertPlanarState(next);
  return next;
}
