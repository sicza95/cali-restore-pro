import type { ControlContract } from '../../control-registry/types';
import { control } from './constants';
import type { DrawingCopy } from './copy';

type Label = keyof DrawingCopy;
type Control = readonly [key: string, label: Label, command: string];

function register(
  owner: ControlContract['owner'],
  prerequisite: string,
  valueSource: string,
  helpKey: Label,
  failure: string,
  entries: readonly Control[],
): ControlContract[] {
  return entries.map(([key, labelKey, command]) => ({
    id: control(key),
    labelKey,
    helpKey,
    command,
    permission: 'Authorized local project surface and unlocked account vault',
    prerequisite,
    valueSource,
    behavior: 'review',
    owner,
    composition: 'Dedicated surface editor',
    unavailable: {
      failure,
      empty: 'Keep navigation available when the mapping image is unavailable.',
      locked: 'Unmount workspace and clear review state',
    },
  }));
}

export const drawingControls: readonly ControlContract[] = [
  ...register(
    'M-14',
    'Supported mapping reference',
    'In-memory viewport options',
    'unavailable',
    'Show a canvas placeholder and hide view fields when there is no decoded reference',
    [
      ['view.original', 'original', 'Toggle mask overlays and drawing availability'],
      ['view.canvas', 'reference', 'Receive preview pan, stroke and point placement input'],
      ['view.zoom', 'zoom', 'Set local reference zoom'],
      ['view.fit', 'fitShort', 'Reset drawing viewport zoom and pan; shows the current zoom'],
      ['view.zoomOut', 'zoomOut', 'Zoom the drawing viewport out by one step'],
      ['view.zoomIn', 'zoomIn', 'Zoom the drawing viewport in by one step'],
    ],
  ),
  ...register(
    'M-14',
    'Brush, master or eraser with an editable mask',
    'In-memory brush options',
    'blocked',
    'Disable drawing for hidden, locked or non-mask layers. Hide strength until enabled.',
    [
      ['brush.pressure', 'pressure', 'Toggle pressure-sensitive review strokes'],
      ['brush.stabilize', 'stabilize', 'Toggle review stroke smoothing'],
      ['brush.strength', 'strength', 'Set smoothing amount'],
      ['brush.outline', 'brushOutline', 'Toggle brush cursor outline'],
      ['brush.finger', 'finger', 'Opt into single-touch marking'],
      ['brush.dot', 'addStroke', 'Finish a single-point stroke at entered coordinates'],
    ],
  ),
  ...register(
    'M-14',
    'Active marking tool and an editable mask',
    'In-memory sketch and selected points',
    'noSketch',
    'Hide inapplicable fields and disable apply until enough valid points exist',
    [
      ['place.x', 'x', 'Set next point horizontal coordinate'],
      ['place.y', 'y', 'Set next point vertical coordinate'],
      ['point.mark', 'mark', 'Select a committed mark on the active mask for editing'],
      ['point.select', 'point', 'Select an editable node'],
      ['point.add', 'addPoint', 'Insert a point at the entered coordinates'],
      ['point.delete', 'deletePoint', 'Remove selected point within mark limits'],
      ['point.x', 'x', 'Move selected point horizontally'],
      ['point.y', 'y', 'Move selected point vertically'],
      ['point.curve', 'curve', 'Toggle an outgoing quadratic handle'],
      ['point.handleX', 'handleX', 'Move selected handle horizontally'],
      ['point.handleY', 'handleY', 'Move selected handle vertically'],
    ],
  ),
  ...register(
    'M-14',
    'Supported reference and applicable layer type',
    'In-memory layer tree and mask styling',
    'removeHelp',
    'Protect master mask, nonempty folders and masks with unresolved drafts',
    [
      ['layer.select', 'layers', 'Select a review layer without changing visibility'],
      ['layer.visibility', 'visibility', 'Toggle mask overlay visibility without selecting it'],
      ['layer.expand', 'expand', 'Expand or collapse a review folder'],
      ['layer.kind', 'kind', 'Choose a damage layer, phase layer or folder'],
      ['layer.add', 'addLayer', 'Add a review layer'],
      ['layer.properties', 'properties', 'Show selected layer properties'],
      ['layer.name', 'name', 'Enter layer name'],
      ['layer.rename', 'rename', 'Apply the layer name in review'],
      ['layer.locked', 'locked', 'Protect a mask from mark changes'],
      ['layer.opacity', 'opacity', 'Change overlay opacity'],
      ['layer.color', 'color', 'Change overlay color'],
      ['layer.pattern', 'pattern', 'Copy a saved pattern version onto the selected layer'],
      ['layer.clone', 'clone', 'Copy committed mask marks into an independent review mask'],
      ['layer.up', 'up', 'Raise selected layer among siblings'],
      ['layer.down', 'down', 'Lower selected layer among siblings'],
      ['layer.remove', 'remove', 'Remove eligible review layer'],
    ],
  ),
  ...register(
    'M-15',
    'Supported reference and eligible draft or history entry',
    'Encrypted layer-owned drafts and bounded surface history',
    'resolveHelp',
    'Show available history and affected layer; require resolution before editing points',
    [
      ['history.mode', 'modeLabel', 'Set per-stroke or manual commit mode without flushing drafts'],
      ['history.commit', 'commit', 'Commit the selected layer’s draft as one review step'],
      ['history.discard', 'discard', 'Drop selected layer’s pending and undone marks'],
      ['history.undo', 'undo', 'Undo pending mark first or undo last review commit'],
      ['history.redo', 'redo', 'Restore an undone draft mark or review commit'],
      ['resolve.commit', 'commit', 'Commit selected layer’s draft before entering point edit'],
      ['resolve.discard', 'discard', 'Discard selected layer’s draft before entering point edit'],
      ['resolve.cancel', 'cancel', 'Keep selected layer’s draft and remain in current tool'],
    ],
  ),
];
