import { registerPlatformControls } from '../../account-access/register-platform-controls';
import { modeButtons, panelButtons, surfaceEditorControl } from './constants';

export const surfaceEditorControls = registerPlatformControls(
  {
    owner: 'M-14',
    permission: 'Authorized local project surface and unlocked account vault',
    composition: 'Authorized surface workspace and dedicated surface editor',
    valueSource: 'Current surface route and in-memory editor view',
    helpKey: 'editor',
    unavailable: {
      failure: 'Keep navigation available and surface the recovery or save error',
      empty: 'Offer the existing mapping image upload and disable image-dependent modes',
      locked: 'Unmount the editor with the project workspace when the vault locks',
    },
  },
  [
    ['open', 'openEditor', 'Open the dedicated editor route', 'Open surface page'],
    ['drawer.menu', 'menu', 'Open or close the navigation drawer', 'Open editor'],
    ['drawer.close', 'closeMenu', 'Close the navigation drawer', 'Open drawer'],
    ['drawer.back', 'back', 'Return to the surface page', 'Open drawer'],
    ['drawer.surface', 'surfaces', 'Open a sibling surface in the editor', 'Open drawer'],
    ['image.upload', 'uploadImage', 'Go to the surface image upload', 'Missing mapping image'],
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
