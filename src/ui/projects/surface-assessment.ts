import { migrateCalibrationInput } from '../../platform/projects/planar-calibration';
import {
  acceptDetail,
  calibrate,
  newPlanarSurface,
  preparePhoto,
  sameSource,
} from '../../platform/projects/planar-state';
import { toLegacyPreparation } from '../../platform/projects/planar-preparation-legacy';
import type {
  AlignmentInput,
  LegacyCalibrationInput,
  LengthUnit,
  PlanarSurface,
  Point as Pixel,
  LegacyPreparation,
  SourceFrame,
} from '../../platform/projects/planar-types';
import { pairKeys } from './surface-review-controls';
import type { ReviewTool } from './surface-review-controls';
import { defaults } from './surface-review-model';
import type { Point, SurfaceDraft } from './surface-review-model';

const pixel = (source: SourceFrame, p: Point): Pixel => [
  (Number(p.x) * source.width) / 100,
  (Number(p.y) * source.height) / 100,
];
const percent = (source: SourceFrame, p: Pixel): Point => ({
  x: String((p[0] / source.width) * 100),
  y: String((p[1] / source.height) * 100),
});
const lengths = (draft: SurfaceDraft) => ({
  width: Number(draft.width),
  height: Number(draft.height),
  unit: draft.unit as LengthUnit,
});

export function preparation(source: SourceFrame, draft: SurfaceDraft): LegacyPreparation {
  const [x, y] = pixel(source, { x: draft.cropX, y: draft.cropY });
  const [w, h] = pixel(source, { x: draft.cropWidth, y: draft.cropHeight });
  return {
    crop: [x, y, w, h],
    rotation: Number(draft.rotation),
    skew: Number(draft.skew),
    perspective: Number(draft.perspective),
    rectify: draft.rectify,
    flip: draft.flip,
  };
}

export function storedPreparation(state: PlanarSurface | undefined, source: SourceFrame) {
  const frame =
    source.id === state?.source.id
      ? state.frame
      : state?.details.find((item) => item.source.id === source.id);
  if (frame && sameSource(frame.source, source)) return frame.input;
}

export function commitAssessment(
  stored: PlanarSurface | undefined,
  reference: SourceFrame,
  source: SourceFrame,
  key: ReviewTool,
  draft: SurfaceDraft,
  automatic: boolean,
) {
  const state = stored ?? newPlanarSurface(reference);
  if (!sameSource(state.source, reference)) throw new Error('Mapping source changed');
  if (key === 'prepare') {
    const input = storedPreparation(state, source);
    if (input && !toLegacyPreparation(input))
      throw new Error('Preparation is unavailable in these controls');
    return preparePhoto(state, source, preparation(source, draft));
  }
  if (key === 'calibrate') {
    const input: LegacyCalibrationInput =
      draft.method === 'lines'
        ? {
            ...lengths(draft),
            method: 'lines',
            horizontal: [
              pixel(source, draft.horizontal.start),
              pixel(source, draft.horizontal.end),
            ],
            vertical: [pixel(source, draft.vertical.start), pixel(source, draft.vertical.end)],
          }
        : { ...lengths(draft), method: 'dimensions' };
    return calibrate(state, input);
  }
  const fraction = Math.sqrt(Number(draft.usable) / 100);
  const input: AlignmentInput = draft.referenceOnly
    ? { method: 'reference' }
    : {
        method: automatic ? 'automatic' : 'manual',
        pairs: pairKeys.map((key) => ({
          detail: pixel(source, draft[key].start),
          reference: pixel(reference, draft[key].end),
        })),
        offset: pixel(reference, { x: draft.offsetX, y: draft.offsetY }),
        usable: [
          ((1 - fraction) * source.width) / 2,
          ((1 - fraction) * source.height) / 2,
          fraction * source.width,
          fraction * source.height,
        ],
      };
  return acceptDetail(state, source, input);
}

export function savedDraft(
  state: PlanarSurface | undefined,
  source: SourceFrame | undefined,
  key: ReviewTool,
  unit: string,
) {
  const draft = defaults(unit);
  if (!state || !source) return draft;
  if (key === 'prepare') {
    const saved = storedPreparation(state, source);
    const input = saved && toLegacyPreparation(saved);
    if (!input) return draft;
    const [x, y, w, h] = input.crop;
    const start = percent(source, [x, y]);
    const size = percent(source, [w, h]);
    return {
      ...draft,
      cropX: start.x,
      cropY: start.y,
      cropWidth: size.x,
      cropHeight: size.y,
      flip: input.flip,
      rectify: input.rectify,
      rotation: String(input.rotation),
      skew: String(input.skew),
      perspective: String(input.perspective),
    };
  }
  if (key === 'calibrate') {
    const input = state.calibration?.input;
    if (!input) return draft;
    const { unit, x, y } = migrateCalibrationInput(input);
    // The current form can only edit a pair of dimensions or a pair of lines.
    if (x?.method === 'line' && y?.method === 'line') {
      draft.method = 'lines';
      draft.horizontal = {
        start: percent(source, x.endpoints[0]),
        end: percent(source, x.endpoints[1]),
      };
      draft.vertical = {
        start: percent(source, y.endpoints[0]),
        end: percent(source, y.endpoints[1]),
      };
    } else if (x?.method === 'dimension' && y?.method === 'dimension') {
      draft.method = 'dimensions';
    } else {
      return { ...draft, unit };
    }
    return { ...draft, unit, width: String(x.length), height: String(y.length) };
  }
  const alignment = state.alignments.find((item) => sameSource(item.source, source));
  if (!alignment) return draft;
  const input = alignment.input;
  if (input.method === 'reference') return { ...draft, referenceOnly: true };
  const offset = percent(state.source, input.offset);
  pairKeys.forEach((key, i) => {
    const pair = input.pairs[i]!;
    draft[key] = {
      start: percent(source, pair.detail),
      end: percent(state.source, pair.reference),
    };
  });
  return {
    ...draft,
    offsetX: offset.x,
    offsetY: offset.y,
    manualPairs: true,
    usable: String(
      Math.min(100, (((100 * input.usable[2]) / source.width) * input.usable[3]) / source.height),
    ),
  };
}
