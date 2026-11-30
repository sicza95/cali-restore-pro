import { describe, expect, it } from 'vitest';
import { captureCheckpoint } from './assessment-checkpoints';
import { changeMappingImage, mappingImage, mappingImageImpact } from './mapping-image';
import { newPlanarSurface } from './planar-state';
import { rect } from './planar-transform';
import { updateSurfaceImages } from './surface-attachments';
import { emptyJournal, journalText } from './surface-journal';
import type { Surface } from './types';

const frame = (id: string) => ({ id, width: 640, height: 480, embeddedPreview: false });
const mask = [rect([0, 0, 32, 32])];

function fixture(): Surface {
  const mapping = {
    ...newPlanarSurface(frame('old')),
    master: mask,
    layers: [
      { id: 'marked', kind: 'damage' as const, mask },
      { id: 'empty', kind: 'damage' as const, mask: [] },
    ],
  };
  const other = newPlanarSurface(frame('detail'));
  return {
    id: 'surface',
    name: 'Wall',
    units: null,
    images: [
      { id: 'old', role: 'mapping' },
      { id: 'detail', role: 'mapping' },
      { id: 'reference', role: 'reference' },
    ],
    assessments: [mapping, other],
    checkpoints: [
      captureCheckpoint('Mapping', mapping),
      captureCheckpoint('Detail', other),
      captureCheckpoint('Detail with old photo', {
        ...other,
        details: [mapping.frame],
      }),
    ],
  };
}

describe('mapping image', () => {
  it('counts nonempty masks, stored drawing drafts and each checkpoint using the source', () => {
    const surface = fixture();
    const journal = journalText({
      ...emptyJournal(),
      conflict: true,
      drafts: [
        { layer: 1, pending: [], undone: [] },
        { layer: 2, pending: [], undone: [] },
      ],
    });
    expect(mappingImageImpact(surface, 'old', journal)).toEqual({
      masks: 2,
      drafts: 2,
      checkpoints: 2,
    });
    expect(mappingImageImpact(surface, 'missing')).toEqual({
      masks: 0,
      drafts: 0,
      checkpoints: 0,
    });
  });

  it('installs only one mapping image while preserving reference attachments', () => {
    const surface = fixture();
    const replacement = changeMappingImage(surface, 'new');
    expect(replacement.images).toEqual([
      { id: 'new', role: 'mapping' },
      { id: 'detail', role: 'reference' },
      { id: 'reference', role: 'reference' },
    ]);
    expect(replacement.checkpoints).toEqual([surface.checkpoints![1]]);
    expect(updateSurfaceImages(surface, replacement.images).assessments).toEqual([
      surface.assessments![1],
    ]);
    expect(mappingImage(surface)?.id).toBe('old');
    expect(() => changeMappingImage(surface, 'reference')).toThrow('already attached');
  });

  it('deletes the canonical mapping without promoting any reference, then permits a fresh upload', () => {
    const surface = fixture();
    const deleted = { ...surface, ...changeMappingImage(surface) };
    expect(mappingImage(deleted)).toBeUndefined();
    expect(deleted.images.map(({ id }) => id)).toEqual(['detail', 'reference']);
    expect(mappingImage({ ...deleted, ...changeMappingImage(deleted, 'new') })?.id).toBe('new');
  });
});
