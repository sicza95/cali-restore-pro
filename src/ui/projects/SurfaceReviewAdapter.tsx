import {
  createEffect,
  createMemo,
  createResource,
  createSignal,
  createUniqueId,
  onCleanup,
  Show,
  untrack,
} from 'solid-js';
import { detailMapping } from '../../platform/projects/planar-alignment';
import { isQuadCrop } from '../../platform/projects/planar-crop';
import { preparationMatrix } from '../../platform/projects/planar-preparation';
import { newPlanarSurface, photoFrame, sameSource } from '../../platform/projects/planar-state';
import type { PlanarSurface, SourceFrame } from '../../platform/projects/planar-types';
import { commitAssessment, preparation, savedDraft, storedPreparation } from './surface-assessment';
import { surfaceMatcher } from './surface-match';
import type { LocalVault } from '../../platform/vault/vault';
import type { SurfaceCopy } from './surface-copy';
import { SurfaceCalibrationFields } from './SurfaceCalibrationFields';
import { SurfaceAlignmentFields } from './SurfaceAlignmentFields';
import { SurfaceToolReasons } from './SurfaceToolReasons';
import { SurfaceViewControls } from './SurfaceViewControls';
import { usePhotoGestures } from './usePhotoGestures';
import { SurfacePhoto } from './SurfacePhoto';
import { SurfaceReviewGuides } from './SurfaceReviewGuides';
import type { ReviewTool } from './surface-review-controls';
import { defaults, surfacePhotoStyle, validateDraft } from './surface-review-model';
import { SurfaceDraftFields } from './SurfaceDraftFields';
import { SurfacePrepareFields } from './SurfacePrepareFields';
import { SurfaceReviewActions } from './SurfaceReviewActions';
import { SurfaceReviewRail } from './SurfaceReviewRail';
const id = (key: string) => 'surface.review.' + key;

export function SurfaceReviewAdapter(props: {
  vault: LocalVault;
  project: string;
  photo?: string;
  reference?: string;
  copy: SurfaceCopy;
  role?: 'main' | 'detail' | 'reference';
  openAlignment?: boolean;
  unit: 'cm' | 'in';
  state?: PlanarSurface;
  busy: boolean;
  onSave: (state: PlanarSurface, previous: PlanarSurface) => Promise<boolean>;
}) {
  const [size, setSize] = createSignal<SourceFrame>();
  const matcher = untrack(() => surfaceMatcher(props.vault, props.project));
  const controller = new AbortController();
  onCleanup(() => controller.abort());
  const [tool, setTool] = createSignal<ReviewTool>();
  const [draft, setDraft] = createSignal(untrack(() => defaults(props.unit)));
  const [automatic, setAutomatic] = createSignal(false);
  const [originalState] = createResource(
    () =>
      tool() && props.reference && props.reference !== props.photo && !props.state
        ? props.reference
        : undefined,
    async (id) => {
      const image = await props.vault
        .files()
        .workingImage({ project: props.project, id }, { signal: controller.signal })
        .catch(() => undefined);
      if (image)
        return { id, ...image.manifest.pixels, embeddedPreview: image.manifest.embeddedPreview };
    },
  );
  const referenceSource = () =>
    !props.reference || props.reference === props.photo
      ? size()
      : (props.state?.source ?? originalState());
  const [notice, setNotice] = createSignal<'applied'>();
  const [original, setOriginal] = createSignal(false);
  const [compare, setCompare] = createSignal(false);
  const [focus, setFocus] = createSignal(false);
  const [zoom, setZoom] = createSignal(100);
  const [rotate, setRotate] = createSignal(0);
  const [pan, setPan] = createSignal({ x: 0, y: 0 });
  const fitView = () => {
    setZoom(100);
    setPan({ x: 0, y: 0 });
  };
  const gestures = usePhotoGestures({
    view: () => ({ ...pan(), zoom: zoom() }),
    set: (view) => {
      setZoom(view.zoom);
      setPan({ x: view.x, y: view.y });
    },
    fit: fitView,
    enabled: () => !!size(),
  });
  const hintId = createUniqueId();
  const toolButtons: Partial<Record<ReviewTool, HTMLButtonElement>> = {};
  const unavailable = (key: ReviewTool) => {
    if (!size()) return props.photo ? props.copy.previewUnavailable : props.copy.empty;
    if (key === 'align' && (props.role === 'main' || !props.reference))
      return props.copy.alignmentUnavailable;
    if (key === 'calibrate' && props.role !== 'main') return props.copy.calibrationUnavailable;
    return '';
  };
  function select(key: ReviewTool) {
    matcher.cancel();
    setDraft(savedDraft(props.state, size(), key, props.unit));
    setAutomatic(
      props.state?.alignments.find((item) => item.source.id === props.photo)?.input.method ===
        'automatic',
    );
    setNotice(undefined);
    setOriginal(false);
    setCompare(false);
    setTool(key);
  }
  if (untrack(() => props.openAlignment)) {
    let opened = false;
    createEffect(() => {
      if (opened || unavailable('align')) return;
      opened = true;
      untrack(() => select('align'));
    });
  }
  function close() {
    const key = tool();
    matcher.cancel();
    setTool(undefined);
    if (key) toolButtons[key]?.focus();
    setOriginal(false);
    setCompare(false);
  }
  async function apply() {
    const next = candidate();
    const reference = referenceSource();
    const previous = props.state ?? (reference && newPlanarSurface(reference));
    if (next && previous && (await props.onSave(next, previous))) {
      setNotice('applied');
      close();
    }
  }
  const candidate = createMemo(() => {
    const key = tool();
    const source = size();
    const reference = referenceSource();
    if (!key || !source || !reference || !validateDraft(key, draft(), source)) return;
    try {
      return commitAssessment(props.state, reference, source, key, draft(), automatic());
    } catch {
      return;
    }
  });
  const valid = () => !!candidate();
  const preview = (key: ReviewTool) =>
    tool() === key && valid() ? draft() : savedDraft(props.state, size(), key, props.unit);
  const saved = () => {
    const source = size();
    return source && storedPreparation(candidate() ?? props.state, source);
  };
  const photoStyle = () => {
    const viewport = { ...pan(), zoom: zoom(), rotate: rotate() };
    if (original()) return surfacePhotoStyle(viewport);
    const source = size();
    const crop = saved()?.crop;
    if (!source || !crop) return surfacePhotoStyle(viewport, preview('prepare'));
    if (isQuadCrop(crop)) {
      const points = crop.points.map(
        ([x, y]) => `${(x / source.width) * 100}% ${(y / source.height) * 100}%`,
      );
      return { ...surfacePhotoStyle(viewport), 'clip-path': `polygon(${points.join(', ')})` };
    }
    const [x, y, w, h] = crop;
    return surfacePhotoStyle(viewport, {
      ...preview('prepare'),
      cropX: String((x / source.width) * 100),
      cropY: String((y / source.height) * 100),
      cropWidth: String((w / source.width) * 100),
      cropHeight: String((h / source.height) * 100),
    });
  };
  const matrix = () => {
    const source = size();
    if (!source || original()) return;
    const state = candidate() ?? props.state;
    const local = preparationMatrix(source, saved() ?? preparation(source, preview('prepare')));
    if (!state || compare()) return local;
    const alignment = state.alignments.find((item) => sameSource(item.source, source));
    const detail =
      state.details.find((item) => sameSource(item.source, source)) ?? photoFrame(source);
    if (alignment && alignment.preparationRevision === detail.revision)
      return detailMapping(state, alignment, detail) ?? local;
    return local;
  };
  const lines = () =>
    !original() && props.role === 'main' && preview('calibrate').method === 'lines'
      ? preview('calibrate')
      : undefined;
  const pairs = () =>
    !original() && tool() === 'align' && draft().manualPairs && !draft().referenceOnly && valid()
      ? draft()
      : undefined;
  return (
    <div class="surface-review" classList={{ 'surface-focus': focus() }}>
      <SurfaceReviewRail
        copy={props.copy}
        tool={tool()}
        unavailable={unavailable}
        select={select}
        buttons={toolButtons}
      />
      <section class="surface-stage" aria-label={props.copy.photo}>
        <div
          ref={gestures.ref}
          class="surface-canvas"
          classList={{ 'surface-compare': compare() }}
          data-control-id="surface.view.canvas"
          role="group"
          aria-label={props.copy.canvas}
          aria-describedby={hintId}
          aria-keyshortcuts={
            size() ? 'ArrowLeft ArrowRight ArrowUp ArrowDown Plus Minus 0' : undefined
          }
          tabIndex={size() ? 0 : -1}
          onPointerDown={gestures.onPointerDown}
          onPointerMove={gestures.onPointerMove}
          onPointerUp={gestures.onPointerUp}
          onPointerCancel={gestures.onPointerCancel}
          onKeyDown={gestures.onKeyDown}
        >
          <Show when={props.photo} fallback={<p>{props.copy.empty}</p>}>
            {(photo) => (
              <SurfacePhoto
                vault={props.vault}
                project={props.project}
                id={photo()}
                copy={props.copy}
                style={photoStyle()}
                zoom={zoom()}
                matrix={matrix()}
                onManifest={(manifest) =>
                  setSize({
                    id: photo(),
                    ...manifest.pixels,
                    embeddedPreview: manifest.embeddedPreview,
                  })
                }
              >
                <SurfaceReviewGuides
                  lines={lines()}
                  pairs={pairs()}
                  rectification={original() ? undefined : preview('prepare')}
                  usable={
                    !original() &&
                    !compare() &&
                    !preview('align').referenceOnly &&
                    (tool() === 'align' ||
                      props.state?.alignments.some((item) => item.source.id === props.photo))
                      ? preview('align').usable
                      : undefined
                  }
                />
              </SurfacePhoto>
            )}
          </Show>
          <Show when={compare() && props.reference}>
            {(reference) => (
              <SurfacePhoto
                vault={props.vault}
                project={props.project}
                id={reference()}
                copy={{ ...props.copy, photo: props.copy.main }}
              >
                <SurfaceReviewGuides pairs={pairs()} reference />
              </SurfacePhoto>
            )}
          </Show>
        </div>
        <SurfaceViewControls
          copy={props.copy}
          disabled={!size()}
          zoom={zoom()}
          setZoom={setZoom}
          fit={() => {
            fitView();
            setRotate(0);
          }}
          rotate={() => setRotate((value) => (value + 90) % 360)}
          focus={focus()}
          setFocus={setFocus}
          hintId={hintId}
        />
      </section>
      <section
        class="surface-inspector"
        aria-label={props.copy.tools}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && tool()) {
            event.preventDefault();
            close();
          }
        }}
      >
        <p class="surface-transient">{props.copy.transient}</p>
        <Show when={notice()}>
          <p role="status">{props.copy.applied}</p>
        </Show>
        <SurfaceToolReasons reason={unavailable} copy={props.copy} />
        <Show when={tool()} keyed fallback={<p>{props.copy.initial}</p>}>
          {(key) => (
            <>
              <h2>{props.copy[key]}</h2>
              <Show when={key === 'prepare'}>
                <SurfacePrepareFields copy={props.copy} draft={draft()} setDraft={setDraft} />
              </Show>
              <Show when={key === 'align'}>
                <SurfaceAlignmentFields
                  matcher={matcher}
                  copy={props.copy}
                  photo={props.photo}
                  reference={props.reference}
                  busy={props.busy}
                  draft={draft()}
                  compare={compare()}
                  setDraft={setDraft}
                  setCompare={setCompare}
                  setAutomatic={setAutomatic}
                />
              </Show>
              <Show when={key === 'calibrate'}>
                <SurfaceCalibrationFields copy={props.copy} draft={draft()} setDraft={setDraft} />
              </Show>
              <SurfaceDraftFields
                tool={key}
                copy={props.copy}
                draft={draft()}
                valid={valid()}
                setDraft={setDraft}
              />
              <Show when={key !== 'calibrate'}>
                <label>
                  <input
                    data-control-id={id('original')}
                    type="checkbox"
                    checked={original()}
                    onChange={(e) => setOriginal(e.currentTarget.checked)}
                  />
                  {props.copy.original}
                </label>
              </Show>
              <Show when={!valid()}>
                <p id="surface-review-invalid">{props.copy.invalidFields}</p>
              </Show>
              <SurfaceReviewActions
                copy={props.copy}
                applyDisabled={!valid() || props.busy || matcher.status() === 'matching'}
                onApply={apply}
                onCancel={close}
                onReset={() => {
                  setAutomatic(false);
                  setDraft(defaults(props.unit));
                }}
              />
            </>
          )}
        </Show>
      </section>
    </div>
  );
}
