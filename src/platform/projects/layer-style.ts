import type { PatternVersion } from './patterns';

export const layerPatternTypes = [
  'diagonal',
  'horizontal',
  'vertical',
  'crosshatch',
  'grid',
  'dots',
] as const;
export type LayerPatternType = (typeof layerPatternTypes)[number];
export const layerStyleBounds = { opacity: [0, 100], stroke: [1, 12], spacing: [4, 64] } as const;

type FillStyle = { visible?: boolean; opacity?: number };
type OutlineStyle = FillStyle & { stroke?: number };
type PatternStyle = OutlineStyle & { type?: LayerPatternType; spacing?: number };
export type LayerStyle = { fill?: FillStyle; pattern?: PatternStyle; outline?: OutlineStyle };

type StyledLayer = {
  color: string;
  opacity: number;
  fill: 'solid' | 'hatch' | 'none';
  outline: boolean;
  pattern?: PatternVersion;
  style?: LayerStyle;
};

export function layerStyle(layer: StyledLayer) {
  const { fill, pattern, outline } = layer.style ?? {};
  const hatch = layer.fill === 'hatch';
  const legacyPattern =
    hatch &&
    pattern?.type === undefined &&
    pattern?.stroke === undefined &&
    pattern?.spacing === undefined;
  const type: LayerPatternType = pattern?.type ?? 'diagonal';
  return {
    fill: { visible: fill?.visible ?? layer.fill === 'solid', opacity: fill?.opacity ?? 100 },
    pattern: {
      visible: pattern?.visible ?? hatch,
      opacity: pattern?.opacity ?? 100,
      type,
      stroke: pattern?.stroke ?? (hatch ? 1 : 2),
      spacing: pattern?.spacing ?? (hatch ? 8 : 6),
      legacy: legacyPattern,
      tile: legacyPattern ? layer.pattern?.tile : undefined,
    },
    outline: {
      visible: outline?.visible ?? layer.outline,
      opacity: outline?.opacity ?? 100,
      stroke: outline?.stroke ?? (layer.outline ? 1 : 2),
    },
  };
}

export function layerPaint(layer: StyledLayer) {
  const style = layerStyle(layer);
  const alpha = (section: Required<FillStyle>) =>
    section.visible ? (layer.opacity / 100) * (section.opacity / 100) : 0;
  return {
    color: layer.color,
    fill: alpha(style.fill),
    pattern: { ...style.pattern, opacity: alpha(style.pattern) },
    outline: { opacity: alpha(style.outline), stroke: style.outline.stroke },
  };
}

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const within = (value: unknown, [min, max]: readonly [number, number]) =>
  value === undefined || (typeof value === 'number' && value >= min && value <= max);

export function validLayerStyle(style: unknown) {
  if (style === undefined) return true;
  if (!record(style)) return false;
  const { opacity, stroke, spacing } = layerStyleBounds;
  return (['fill', 'pattern', 'outline'] as const).every((key) => {
    const section = style[key];
    if (section === undefined) return true;
    if (!record(section)) return false;
    return (
      (section.visible === undefined || typeof section.visible === 'boolean') &&
      within(section.opacity, opacity) &&
      (key === 'fill' || within(section.stroke, stroke)) &&
      (key !== 'pattern' ||
        (within(section.spacing, spacing) &&
          (section.type === undefined || layerPatternTypes.some((type) => type === section.type))))
    );
  });
}
