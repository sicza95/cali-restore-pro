import { createEffect, createMemo, createSignal, onCleanup } from 'solid-js';
import { migratePreparation } from '../../../../platform/projects/planar-preparation-legacy';
import {
  preparationMatrix,
  samePreparation,
} from '../../../../platform/projects/planar-preparation';
import { preparePhoto } from '../../../../platform/projects/planar-state';
import { photoHistory, recordHistory } from '../../../../platform/projects/surface-journal';
import type { SurfaceJournal } from '../../../../platform/projects/surface-journal';
import type { PlanarSurface, Preparation } from '../../../../platform/projects/planar-types';

export function createCropDraft(options: {
  state: () => PlanarSurface | undefined;
  journal: () => SurfaceJournal | undefined;
  save: (journal: SurfaceJournal, state?: PlanarSurface) => Promise<boolean>;
  busy: () => boolean;
}) {
  const [working, setWorking] = createSignal<{
    frame: PlanarSurface['frame'];
    input: Preparation;
  }>();
  const [saving, setSaving] = createSignal(false);
  const [failed, setFailed] = createSignal(false);
  const committed = createMemo(() => {
    const frame = options.state()?.frame;
    return frame && migratePreparation(frame.input);
  });
  const saved = createMemo(() => {
    const journal = options.journal();
    if (!journal?.conflict) return journal?.cropDraft;
  });
  const local = () => {
    const edit = working();
    return edit?.frame === options.state()?.frame ? edit?.input : undefined;
  };
  const dirty = () => {
    const before = committed();
    const next = local();
    return next && before ? !samePreparation(before, next) : !!saved();
  };
  const input = createMemo(() => local() ?? saved() ?? committed(), undefined, {
    equals: (a, b) => a === b || (!!a && !!b && samePreparation(a, b)),
  });
  const blocked = () => !options.state() || !options.journal() || !!options.journal()?.conflict;
  const busy = () => blocked() || saving() || options.busy();

  function edit(next: Preparation) {
    const frame = options.state()?.frame;
    if (!frame || blocked()) return false;
    try {
      preparationMatrix(frame.source, next);
    } catch {
      return false;
    }
    if (input() && samePreparation(input()!, next)) return true;
    setWorking({ frame, input: next });
    setFailed(false);
    return true;
  }

  async function persist(action: 'draft' | 'apply' | 'discard') {
    const journal = options.journal();
    const state = options.state();
    const next = input();
    if (!journal || !state || !next || busy()) return false;
    const snapshot = working();
    setSaving(true);
    setFailed(false);
    try {
      const assessment =
        action === 'apply' && dirty() ? preparePhoto(state, state.source, next) : state;
      const cropDraft = action === 'draft' && dirty() ? next : undefined;
      if (assessment !== state || cropDraft || journal.cropDraft) {
        const updated = { ...journal, cropDraft };
        const accepted = await options.save(
          assessment === state
            ? updated
            : recordHistory(updated, photoHistory(state, assessment, 'appliedFrame')),
          assessment === state ? undefined : assessment,
        );
        if (!accepted) {
          setFailed(true);
          return false;
        }
      }
      if (snapshot === working()) setWorking(undefined);
      return true;
    } catch {
      setFailed(true);
      return false;
    } finally {
      setSaving(false);
    }
  }

  createEffect(() => {
    if (!local() || busy() || failed()) return;
    const timer = setTimeout(() => void persist('draft'), 220);
    onCleanup(() => clearTimeout(timer));
  });

  return {
    input,
    edit,
    dirty,
    busy,
    failed,
    saving,
    pending: () => !!local(),
    apply: () => persist('apply'),
    discard: () => persist('discard'),
  };
}
