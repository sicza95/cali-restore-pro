import { projectAssetIds } from './browser/assets';
import { validateProject } from './projects';
import { sealRevision } from './revisions';
import type { RevisionBase, RevisionKey } from './revisions';

/** Declare references from the exact graph sealed for ordinary sync or a Bin command. */
export function sealProjectRevision(
  project: string,
  state: RevisionBase,
  key: RevisionKey,
  text: string,
) {
  const graph = validateProject(JSON.parse(text), project);
  return sealRevision(project, state, key, text, projectAssetIds(graph));
}
