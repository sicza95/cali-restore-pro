import { resetOverride, resolveSettings } from '../../../platform/projects/settings';
import type { Units } from '../../../platform/projects/types';
import { useProjectDefaults } from '../../organisations/defaults/useProjectDefaults';
import type { SurfaceWorkspaceProps } from '../surface-workspace-types';
import type { createSurfaceWorkspaceData } from '../createSurfaceWorkspaceData';

export function createEditorUnits(
  props: SurfaceWorkspaceProps,
  data: Pick<ReturnType<typeof createSurfaceWorkspaceData>, 'saveSurface'>,
) {
  const account = useProjectDefaults(() => props.project);
  const inherited = () =>
    resolveSettings(account(), props.project, { objectId: props.object.id }).restoration.units
      .value;
  const system = () => props.surface.overrides?.restoration?.units ?? props.surface.units;
  const set = (next: Units | null) => {
    const current = props.surface.overrides ?? {};
    const overrides = next
      ? { ...current, restoration: { ...current.restoration, units: next } }
      : resetOverride(current, 'restoration', 'units');
    return props.onRun(() => data.saveSurface({ units: next, overrides }));
  };
  return { inherited, system, set };
}
