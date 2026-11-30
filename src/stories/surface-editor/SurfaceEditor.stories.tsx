import type { Meta, StoryObj } from 'storybook-solidjs-vite';
import { userEvent, within } from 'storybook/test';
import { BrushEditorExample } from './BrushEditorExample';
import { CropEditorExample } from './CropEditorExample';
import { HistoryEditorExample } from './HistoryEditorExample';
import { MeasureEditorExample } from './MeasureEditorExample';
import { PenEditorExample } from './PenEditorExample';
import { SurfaceEditorExample } from './SurfaceEditorExample';

const meta = {
  title: 'Editor/Surface editor',
  component: SurfaceEditorExample,
  globals: { viewport: { value: 'ipadLandscape', isRotated: false } },
} satisfies Meta<typeof SurfaceEditorExample>;

export default meta;
type Story = StoryObj<typeof meta>;

const portrait = { viewport: { value: 'ipadPortrait', isRotated: false } };

export const Landscape: Story = {};
export const Portrait: Story = { globals: portrait };
export const LandscapeDrawer: Story = { args: { initialDrawer: true } };
export const PortraitDrawer: Story = { ...LandscapeDrawer, globals: portrait };
export const LandscapeLayers: Story = { args: { initialPanel: 'layers' } };
export const PortraitLayers: Story = { ...LandscapeLayers, globals: portrait };
export const LayerStyle: Story = {
  ...LandscapeLayers,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole('button', { name: 'Layer properties · Cleaning' }));
    for (const name of ['Fill settings', 'Pattern settings', 'Outline settings'])
      await userEvent.click(canvas.getByRole('button', { name }));
  },
};
export const LandscapeHistory: Story = { render: () => <HistoryEditorExample /> };
export const PortraitHistory: Story = { ...LandscapeHistory, globals: portrait };
export const LandscapeOpaque: Story = {
  ...LandscapeLayers,
  globals: { transparency: 'opaque' },
};
export const PortraitOpaque: Story = {
  ...LandscapeLayers,
  globals: { ...portrait, transparency: 'opaque' },
};
export const LandscapeEmptyImage: Story = { args: { initialEmpty: true } };
export const PortraitEmptyImage: Story = { ...LandscapeEmptyImage, globals: portrait };
export const LandscapeSingleImage: Story = { args: { initialImage: 'single' } };
export const PortraitSingleImage: Story = { ...LandscapeSingleImage, globals: portrait };
export const LandscapeReferenceImages: Story = { args: { initialImage: 'references' } };
export const PortraitReferenceImages: Story = { ...LandscapeReferenceImages, globals: portrait };
export const LandscapeCrop: Story = { render: () => <CropEditorExample /> };
export const PortraitCrop: Story = { ...LandscapeCrop, globals: portrait };
export const LandscapeMeasure: Story = { render: () => <MeasureEditorExample selected /> };
export const PortraitMeasure: Story = { ...LandscapeMeasure, globals: portrait };
export const LandscapeBrush: Story = { render: () => <BrushEditorExample /> };
export const PortraitBrush: Story = { ...LandscapeBrush, globals: portrait };
export const LandscapePen: Story = { render: () => <PenEditorExample /> };
export const PortraitPen: Story = { ...LandscapePen, globals: portrait };
