import type { BinDisplay } from '../../vault/bin-store';
import { seal } from '../../vault/crypto';
import type { RevisionKey } from '../revisions';
import type { BinBundle } from './bundle';
import { BinError } from './errors';
import { sealChunks } from './hosted-chunks';

/** Seal recovery data under its deletion ID, for both trash and restore splits. */
export async function sealHostedRecovery(
  key: RevisionKey,
  project: string,
  bundle: BinBundle,
  display: BinDisplay,
) {
  const { manifest, ref, chunks } = bundle;
  const id = manifest.deletionId;
  if (manifest.coverage.missing.length || chunks.length > 64)
    throw new BinError('incomplete_recovery');
  const sealedText = (purpose: string, text: string) =>
    seal(key.key, project, `bin:${id}:${purpose}`, text).then(({ salt, ciphertext }) => ({
      salt,
      ciphertext,
    }));
  const [sealedManifest, sealedDisplay, staged] = await Promise.all([
    sealedText('manifest', JSON.stringify(manifest)),
    sealedText('display', JSON.stringify(display)),
    sealChunks(key, project, id, chunks),
  ]);
  return {
    descriptor: {
      deletionId: id,
      manifestSchema: manifest.schema,
      manifestSha256: ref.sha256,
      coverageMissing: manifest.coverage.missing,
      sourceRevision: manifest.sourceRevision,
      logicalBytes: manifest.logicalBytes,
      chunkCount: chunks.length,
      assets: manifest.assets,
      display: sealedDisplay,
      manifest: sealedManifest,
    },
    staged,
  };
}
