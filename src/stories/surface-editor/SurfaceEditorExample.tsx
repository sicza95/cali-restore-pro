import { createSignal, untrack } from 'solid-js';
import { LayerPanel, SurfaceEditor } from '../../ui';
import type { EditorLayer, LayerId, SaveState } from '../../ui';
import { drawingCopy } from '../../ui/editor/drawing-review/copy';
import { workspaceCopy } from '../../ui/editor/drawing-review/workspace-copy';
import { modeButtons, surfaceEditorControl } from '../../ui/editor/surface-editor/constants';
import { surfaceEditorCopy } from '../../ui/editor/surface-editor/copy';
import type {
  Insets,
  SurfaceEditorMode,
  SurfaceEditorPanel,
} from '../../ui/editor/surface-editor/types';
import './styles.css';

const modes = modeButtons.map(({ id }) => id);

export function SurfaceEditorExample(props: {
  language?: 'en' | 'hu';
  initialDrawer?: boolean;
  initialPanel?: SurfaceEditorPanel;
  initialEmpty?: boolean;
  saveState?: SaveState;
}) {
  const lang = () => props.language ?? 'en';
  const c = () => surfaceEditorCopy[lang()];
  const draw = () => drawingCopy(lang());
  const surfaces = () => ['1', '2'].map((id) => ({ id, name: `${c().surfaces} · ${id}` }));
  const [surface, setSurface] = createSignal('1');
  const [mode, setMode] = createSignal<SurfaceEditorMode>(
    untrack(() => props.initialEmpty) ? 'image' : 'brush',
  );
  const [panel, setPanel] = createSignal(untrack(() => props.initialPanel));
  const [drawer, setDrawer] = createSignal(!!untrack(() => props.initialDrawer));
  const [insets, setInsets] = createSignal<Insets>({ top: 0, right: 0, bottom: 0, left: 0 });
  const [zoom, setZoom] = createSignal(100);
  const [active, setActive] = createSignal<LayerId>('2');
  const [layerVisible, setLayerVisible] = createSignal(true);
  const layers = (): EditorLayer[] => [
    {
      id: '1',
      name: draw().master,
      kind: 'master',
      visible: true,
      locked: false,
      swatch: { color: '#72d9e4', fill: 'none' },
    },
    {
      id: '2',
      name: draw().phase,
      kind: 'phase',
      visible: layerVisible(),
      locked: false,
      swatch: { color: '#8ad5b0', fill: 'solid' },
    },
  ];
  const [stroke, setStroke] = createSignal(true);
  return (
    <div id="surface-editor-story">
      <SurfaceEditor
        language={lang()}
        mode={mode()}
        onMode={setMode}
        enabledModes={props.initialEmpty ? ['image'] : modes}
        undo={{
          label: `${draw().undo} · ${draw().stroke} · ${draw().phase}`,
          disabled: !!props.initialEmpty || !stroke(),
          onUndo: () => setStroke(false),
        }}
        redo={{
          label: `${draw().redo} · ${draw().stroke} · ${draw().phase}`,
          disabled: !!props.initialEmpty || stroke(),
          onRedo: () => setStroke(true),
        }}
        panel={panel()}
        onPanel={setPanel}
        layersPanel={
          <LayerPanel
            copy={workspaceCopy(lang())}
            empty={props.initialEmpty}
            tree
            layers={layers()}
            active={active()}
            onSelect={setActive}
            onToggleVisible={(id) => id === '2' && setLayerVisible((value) => !value)}
          />
        }
        historyPanel={
          <ul class="surface-editor-story-history">
            <li>{stroke() ? `${draw().stroke} · ${draw().phase}` : draw().historyEmpty}</li>
          </ul>
        }
        saveState={props.saveState ?? 'saved'}
        drawerOpen={drawer()}
        onDrawer={setDrawer}
        drawer={{
          backHref: '#surface-editor-story',
          backLabel: c().back,
          surfaces: surfaces(),
          currentId: surface(),
          onSelect: (id) => {
            setSurface(id);
            setDrawer(false);
          },
        }}
        zoom={{
          percent: zoom(),
          onZoomIn: () => setZoom((value) => Math.min(800, value + 25)),
          onZoomOut: () => setZoom((value) => Math.max(100, value - 25)),
          onFit: () => setZoom(100),
        }}
        canvas={
          <div
            data-surface-canvas
            classList={{ 'surface-editor-story-canvas': !props.initialEmpty }}
            style={{
              'background-position': `${(insets().left - insets().right) / 2}px ${(insets().top - insets().bottom) / 2}px`,
            }}
          />
        }
        onInsets={setInsets}
      >
        {props.initialEmpty && (
          <>
            <p>{c().uploadImageHelp}</p>
            <a
              class="surface-editor-link"
              href="#surface-editor-story"
              data-control-id={surfaceEditorControl('image.upload')}
            >
              {c().uploadImage}
            </a>
          </>
        )}
      </SurfaceEditor>
    </div>
  );
}
