export type LayerPurpose = 'treatment' | 'condition';
export type LayerKind = 'master' | 'damage' | 'phase' | 'folder';
export type LayerPurposeFields = { purpose?: LayerPurpose; workPhase?: string };

type LayerRole = LayerPurposeFields & { kind: LayerKind };

export function layerPurpose(layer: LayerRole): LayerPurpose | undefined {
  if (layer.kind === 'master' || layer.kind === 'folder') return;
  return layer.purpose ?? (layer.kind === 'damage' ? 'condition' : 'treatment');
}

export const treatmentLayerKey = (surface: string, source: string, layer: string) =>
  JSON.stringify([surface, source, layer]);

const legacyPhasePrefix = 'layer:';
export const defaultPhaseId = (surface: string, source: string, layer: string) =>
  legacyPhasePrefix + treatmentLayerKey(surface, source, layer);

export function migrateLayer<T extends LayerRole>(
  layer: T,
  surface: string,
  source: string,
  key: string,
): T {
  if (layer.purpose !== undefined) return layer;
  const purpose = layerPurpose(layer);
  if (!purpose) return layer;
  return purpose === 'condition'
    ? { ...layer, purpose }
    : { ...layer, purpose, workPhase: defaultPhaseId(surface, source, key) };
}

export function validLayerPurpose(layer: LayerRole) {
  if (layer.purpose === undefined) return layer.workPhase === undefined;
  if (layer.kind === 'damage')
    return layer.purpose === 'condition' && layer.workPhase === undefined;
  return layer.kind === 'phase' && layer.purpose === 'treatment' && validPhaseId(layer.workPhase);
}

export const validPhaseId = (id: unknown): id is string =>
  typeof id === 'string' && id.length > 0 && id === id.trim();

export function legacyLayer<T extends LayerRole>(layer: T, generatedId: string): T {
  if (layer.purpose === 'condition' || layer.workPhase === generatedId) {
    const legacy = { ...layer };
    delete legacy.purpose;
    delete legacy.workPhase;
    return legacy;
  }
  return layer;
}
