import { control } from '../../../editor/drawing-review/constants';
import { surfaceEditorControl } from '../../../editor/surface-editor/constants';

/** Controls the legacy drawing workspace does not have are registered for the dedicated editor. */
const editorOnly = new Set([
  'addCancel',
  'addName',
  'addOpen',
  'clear',
  'move',
  'moveUp',
  'moveDown',
  'moveInto',
  'moveOut',
  'purpose',
  'workPhase',
]);

export const layerControl = (id: string) =>
  editorOnly.has(id) || /^(fill|pattern|outline)\./.test(id)
    ? surfaceEditorControl(`layers.${id}`)
    : control(`layer.${id}`);
