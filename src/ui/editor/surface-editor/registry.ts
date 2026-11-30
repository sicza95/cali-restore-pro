import { registerPlatformControls } from '../../account-access/register-platform-controls';
import { modeButtons, panelButtons, surfaceEditorControl } from './constants';
import { cropAdjustments } from './crop-mode/constants';

export const surfaceEditorControls = registerPlatformControls(
  {
    owner: 'M-14',
    permission: 'Authorized local project surface and unlocked account vault',
    composition: 'Authorized surface workspace and dedicated surface editor',
    valueSource: 'Current surface route and in-memory editor view',
    helpKey: 'editor',
    unavailable: {
      failure: 'Keep navigation available and surface the recovery or save error',
      empty: 'Offer a mapping image upload and disable image-dependent modes',
      locked: 'Unmount the editor with the project workspace when the vault locks',
    },
  },
  [
    ['open', 'openEditor', 'Open the dedicated editor route', 'Open surface page'],
    ['drawer.menu', 'menu', 'Open or close the navigation drawer', 'Open editor'],
    ['drawer.close', 'closeMenu', 'Close the navigation drawer', 'Open drawer'],
    ['drawer.back', 'back', 'Return to the surface page', 'Open drawer'],
    ['drawer.surface', 'surfaces', 'Open a sibling surface in the editor', 'Open drawer'],
    ['image.file', 'mapping', 'Select an original image file', 'Image mode'],
    [
      'image.upload',
      'uploadImage',
      'Import the mapping image and open Crop/Rectify',
      'Missing mapping image',
    ],
    [
      'image.replace',
      'replace',
      'Select a replacement mapping image for review',
      'Mapping image exists',
    ],
    ['image.delete', 'remove', 'Review removal of the mapping image', 'Mapping image exists'],
    [
      'image.confirm',
      'replaceConfirm',
      'Apply the reviewed mapping image change',
      'Impact review complete',
    ],
    ['image.cancel', 'cancel', 'Cancel the mapping image change', 'Confirmation open'],
    ['image.close', 'close', 'Close mapping image confirmation', 'Confirmation open'],
    ['image.import.cancel', 'cancel', 'Cancel image import', 'Import in progress'],
    ['image.reference.upload', 'addReference', 'Import a reference image', 'Image mode'],
    [
      'image.reference.more',
      'more',
      'Open actions for the reference image',
      'Reference image exists',
    ],
    [
      'image.reference.align',
      'align',
      'Open manual and automatic alignment for the reference',
      'Mapping and reference images exist',
    ],
    ...[
      ['flip', 'Flip horizontally'],
      ['turn', 'Rotate counterclockwise by 90 degrees'],
      ['free', 'Enable free quadrilateral crop'],
      ['reset', 'Reset the frame and adjustments'],
      ['show', 'Show crop adjustments'],
      ['hide', 'Hide crop adjustments'],
      ['apply', 'Apply the frame and enter Measure'],
      ['discard', 'Discard the crop draft'],
      ['handles', 'Reveal keyboard controls for frame handles'],
      ['leave.stay', 'Stay in Crop'],
      ['leave.apply', 'Apply the frame and continue'],
      ['leave.discard', 'Discard the frame and continue'],
    ].map(([id, action]) => [`crop.${id}`, `crop.${id}`, action!, 'Crop mode'] as const),
    ...[
      ['system', 'Set the surface measurement system'],
      ['unit', 'Set the measurement unit and convert lengths'],
      ['width', 'Type the width when no horizontal line measures it'],
      ['height', 'Type the height when no vertical line measures it'],
      ['add.x', 'Add a horizontal scale line'],
      ['add.y', 'Add a vertical scale line'],
      ['remove', 'Delete the selected scale line'],
      ['length.x', 'Type the length of the horizontal scale line'],
      ['length.y', 'Type the length of the vertical scale line'],
    ].map(([id, action]) => [`measure.${id}`, `measure.${id}`, action!, 'Measure mode'] as const),
    ...[
      ['tool.brush', 'Pick the brush (B)'],
      ['tool.eraser', 'Pick the eraser (E)'],
      ['size.slider', 'Set the active tool size with a slider'],
      ['size.number', 'Type the active tool size'],
      ['settings', 'Open brush pressure, smoothing, outline and finger options'],
      ['apply', 'Apply the brush draft (Enter)'],
      ['discard', 'Discard the brush draft (Escape)'],
    ].map(([id, action]) => [`brush.${id}`, `brush.${id}`, action!, 'Brush mode'] as const),
    ...[
      ['tool.pen', 'Pick the pen (P)'],
      ['tool.rectangle', 'Draw a rectangle'],
      ['tool.ellipse', 'Draw an ellipse'],
      ['tool.line', 'Draw a line with a width'],
      ['operation.add', 'Add the path to the layer'],
      ['operation.subtract', 'Remove the path from the layer'],
      ['edit.points', 'Add and move path points'],
      ['edit.move', 'Move the whole path'],
      ['edit.handles', 'Pull out mirrored curve handles'],
      ['edit.single', 'Move one curve handle on its own'],
      ['leave.stay', 'Stay in Pen'],
      ['leave.apply', 'Apply the path and continue'],
      ['leave.discard', 'Discard the path and continue'],
      ['line.width', 'Type the line width'],
      ['point.delete', 'Delete the selected point (Delete)'],
      ['path.close', 'Close or open the path'],
      ['apply', 'Apply the path (Enter)'],
      ['discard', 'Discard the path (Escape)'],
    ].map(([id, action]) => [`pen.${id}`, `pen.${id}`, action!, 'Pen mode'] as const),
    ...[
      ['purpose', 'Choose treatment or condition for a new layer'],
      ['workPhase', 'Choose a new or existing project work phase'],
      ['addName', 'Enter the new layer or folder name'],
      ['addOpen', 'Open the new layer or folder form'],
      ['addCancel', 'Close the new layer or folder form'],
      ['clear', 'Clear saved geometry from an unlocked mask'],
    ].map(([id, action]) => [`layers.${id}`, `layers.${id}`, action!, 'Layers panel'] as const),
    ...cropAdjustments.flatMap(({ key }) =>
      (['slider', 'number', 'reset'] as const).map(
        (kind) =>
          [
            `crop.${key}.${kind}`,
            `crop.${key}`,
            `Edit ${key} using ${kind}`,
            'Crop adjustments',
          ] as const,
      ),
    ),
    ...Array.from(
      { length: 8 },
      (_, index) =>
        [
          `crop.handle.${index}`,
          'crop.frame',
          'Move a crop handle with arrow keys',
          'Frame handles open',
        ] as const,
    ),
    ...modeButtons.map(
      ({ id }) =>
        [
          `mode.${id}`,
          `mode.${id}`,
          `Switch the surface editor to ${id} mode`,
          id === 'image' ? 'Open editor' : 'Surface has a mapping image',
        ] as const,
    ),
    ...panelButtons.map(
      ({ id }) => [`panel.${id}`, `panel.${id}`, `Toggle the ${id} panel`, 'Open editor'] as const,
    ),
  ].map(
    ([id, label, command, prerequisite]) =>
      [surfaceEditorControl(id), label, command, prerequisite] as const,
  ),
);
