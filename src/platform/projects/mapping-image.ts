import { checkpointSources } from './assessment-checkpoints';
import { storedDraftCount } from './surface-journal';
import type { Attachment, Surface } from './types';

export const mappingImage = (surface: Surface) =>
  surface.images.find(({ role }) => role === 'mapping');

function affectedCheckpoints(surface: Surface, source: string) {
  return surface.checkpoints?.filter(({ assessment }) =>
    checkpointSources(assessment).some(({ id }) => id === source),
  );
}

export function mappingImageImpact(surface: Surface, source: string, journal?: string) {
  const assessment = surface.assessments?.find((entry) => entry.source.id === source);
  return {
    masks:
      Number(!!assessment?.master?.length) +
      (assessment?.layers.filter(({ mask }) => mask.length > 0).length ?? 0),
    drafts: storedDraftCount(journal),
    checkpoints: affectedCheckpoints(surface, source)?.length ?? 0,
  };
}

export type MappingImageImpact = ReturnType<typeof mappingImageImpact>;

/** Replace or detach the canonical source. Extra mapping attachments from older saves become references. */
export function changeMappingImage(surface: Surface, next?: string) {
  const previous = mappingImage(surface);
  if (next && surface.images.some(({ id }) => id === next))
    throw new Error('Mapping image is already attached');
  const images: Attachment[] = surface.images.flatMap((image) => {
    if (image.id === previous?.id) return next ? [{ id: next, role: 'mapping' }] : [];
    return [image.role === 'mapping' ? { ...image, role: 'reference' } : image];
  });
  if (!previous && next) images.push({ id: next, role: 'mapping' });
  const affected = previous && affectedCheckpoints(surface, previous.id);
  return {
    images,
    checkpoints: affected?.length
      ? surface.checkpoints?.filter((entry) => !affected.includes(entry))
      : surface.checkpoints,
  };
}
