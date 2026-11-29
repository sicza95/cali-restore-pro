import type { Language } from '../../platform/i18n/language';
import { commitDrawing } from '../../platform/projects/drawing-state';
import { defaultPreparation } from '../../platform/projects/planar-preparation';
import { newPlanarSurface, preparePhoto } from '../../platform/projects/planar-state';
import type { SourceFrame } from '../../platform/projects/planar-types';
import { newLayer } from '../../ui/editor/drawing-review/constants';
import { storedLayers } from '../../ui/editor/drawing-review/drawing-document';
import type { Layer } from '../../ui/editor/drawing-review/types';

const source: SourceFrame = {
  id: 'synthetic-photo',
  width: 1040,
  height: 700,
  embeddedPreview: false,
};

export function fixtureState(perspective: boolean, language: Language) {
  const state = newPlanarSurface(source);
  const preparation = defaultPreparation(source);
  const input = perspective
    ? preparePhoto(state, source, {
        ...preparation,
        crop: {
          kind: 'quad',
          points: [
            [95, 82],
            [930, 50],
            [993, 610],
            [145, 656],
          ],
        },
        rotation: 4,
      })
    : state;
  const layers: Layer[] = [
    newLayer(1, 'master'),
    {
      ...newLayer(2, 'damage'),
      name: language === 'hu' ? 'Felületi veszteség' : 'Surface loss',
      base: [
        [
          [269, 193],
          [418, 177],
          [471, 295],
          [309, 335],
          [239, 271],
        ],
      ],
    },
    {
      ...newLayer(3, 'phase'),
      name: language === 'hu' ? 'Tisztítás' : 'Cleaning',
      fill: 'hatch',
      base: [
        [
          [576, 285],
          [866, 317],
          [838, 486],
          [595, 535],
        ],
      ],
    },
  ];
  return commitDrawing(input, storedLayers(layers, source));
}

export async function fixtureImage() {
  const canvas = document.createElement('canvas');
  canvas.width = source.width;
  canvas.height = source.height;
  const context = canvas.getContext('2d')!;
  const gradient = context.createLinearGradient(0, 0, source.width, source.height);
  gradient.addColorStop(0, '#284550');
  gradient.addColorStop(0.5, '#788e8e');
  gradient.addColorStop(1, '#b09a77');
  context.fillStyle = gradient;
  context.fillRect(0, 0, source.width, source.height);
  for (let y = 0; y < 14; y++) {
    for (let x = 0; x < 21; x++) {
      context.fillStyle = (x + y) % 2 ? 'rgb(12 26 37 / 32%)' : 'rgb(232 235 207 / 18%)';
      context.fillRect(x * 50, y * 50, 50, 50);
    }
  }
  const image = new Image();
  image.src = canvas.toDataURL();
  await image.decode();
  return image;
}
