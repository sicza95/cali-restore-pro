import type { LayerPatternType } from './layer-style';

export function layerPatternGeometry(type: LayerPatternType, spacing: number, stroke: number) {
  const mid = spacing / 2;
  const horizontal = `M0 ${mid}H${spacing}`;
  const vertical = `M${mid} 0V${spacing}`;
  // Draw through neighboring tiles so the diagonals join at the corners.
  const diagonal =
    `M${-spacing} ${-spacing}L${2 * spacing} ${2 * spacing}` +
    `M${-spacing} 0L${spacing} ${2 * spacing}M0 ${-spacing}L${2 * spacing} ${spacing}`;
  switch (type) {
    case 'diagonal':
      return { path: diagonal };
    case 'horizontal':
      return { path: horizontal };
    case 'vertical':
      return { path: vertical };
    case 'crosshatch':
      return {
        path:
          `${diagonal}M${-spacing} ${2 * spacing}L${2 * spacing} ${-spacing}` +
          `M${-spacing} ${spacing}L${spacing} ${-spacing}M0 ${2 * spacing}L${2 * spacing} 0`,
      };
    case 'grid':
      return { path: horizontal + vertical };
    case 'dots':
      return { dot: Math.min(stroke, spacing) / 2 };
  }
}
