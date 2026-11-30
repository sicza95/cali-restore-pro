import type { Language } from '../../../platform/i18n/language';
import type { LocalVault } from '../../../platform/vault/vault';
import { control } from '../../editor/drawing-review/constants';
import type { DrawingCopy } from '../../editor/drawing-review/copy';
import type { DrawingReview } from '../../editor/drawing-review/createDrawingReview';
import { DrawingDraftBar, DrawingHistory } from '../../editor/drawing-review/DrawingHistory';
import { DrawingLayers, toggleFolder } from '../../editor/drawing-review/DrawingLayers';
import { workspaceCopy } from '../../editor/drawing-review/workspace-copy';
import { editorLayers } from '../../editor/drawing-review/workspace-props';
import { LayerPanel } from '../../editor/layer-panel/LayerPanel';

type PanelProps = {
  model: DrawingReview;
  copy: DrawingCopy;
  /** False until the surface has an assessment to show. */
  ready: boolean;
};

export function SurfaceLayersPanel(props: PanelProps & { language: Language; vault: LocalVault }) {
  const busy = () => props.model.busy();
  return (
    <LayerPanel
      copy={workspaceCopy(props.language)}
      empty={!props.ready}
      layers={props.ready ? editorLayers(props.model, props.copy) : []}
      active={String(props.model.selected())}
      onSelect={(id) => {
        if (!busy()) props.model.select(Number(id));
      }}
      onToggleVisible={(id) => {
        const layer = props.model.layers().find((row) => row.id === Number(id));
        if (layer && !busy()) void props.model.update(layer.id, { visible: !layer.visible });
      }}
      tree
      rowControlId={(kind) => control(`layer.${kind}`)}
      onToggleExpand={(id) => {
        if (!busy()) toggleFolder(props.model, Number(id));
      }}
      lead={
        <fieldset disabled={busy()} class="drawing-layer-controls">
          <DrawingDraftBar
            model={props.model}
            copy={props.copy}
            onCommit={() => void props.model.commitDraft()}
            onDiscard={() => void props.model.discardDraft()}
          />
        </fieldset>
      }
      detail={
        <fieldset disabled={busy()} class="drawing-layer-controls">
          <DrawingLayers model={props.model} copy={props.copy} vault={props.vault} />
        </fieldset>
      }
    />
  );
}

export function SurfaceHistoryPanel(props: PanelProps) {
  return (
    <fieldset disabled={props.model.busy() || !props.ready} class="drawing-layer-controls">
      <DrawingHistory model={props.model} copy={props.copy} />
    </fieldset>
  );
}
