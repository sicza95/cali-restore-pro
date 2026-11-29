import type { Meta, StoryObj } from 'storybook-solidjs-vite';
import { SurfaceCanvasExample } from './SurfaceCanvasExample';

const meta = {
  title: 'Editor/Surface Canvas',
  component: SurfaceCanvasExample,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof SurfaceCanvasExample>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Landscape: Story = {
  globals: { viewport: { value: 'ipadLandscape', isRotated: false } },
};

export const Portrait: Story = {
  args: { perspective: true },
  globals: { viewport: { value: 'ipadPortrait', isRotated: false } },
};

export const PerspectiveWithInsets: Story = {
  args: { perspective: true, panel: true },
  globals: { viewport: { value: 'ipadLandscape', isRotated: false } },
};
