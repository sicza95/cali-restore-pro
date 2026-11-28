import { seal } from '../../vault/crypto';
import type { RevisionKey } from '../revisions';
import type { HostedChunk } from './hosted-remote';

type Bytes = Uint8Array<ArrayBuffer>;
const hex = (bytes: ArrayBuffer) =>
  Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
const base64 = (bytes: Uint8Array) =>
  btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''));
const sha256 = async (bytes: Bytes) => hex(await crypto.subtle.digest('SHA-256', bytes));

export async function sealChunks(key: RevisionKey, project: string, id: string, chunks: Bytes[]) {
  return Promise.all(
    chunks.map(async (chunk, index): Promise<HostedChunk> => {
      const { salt, ciphertext } = await seal(
        key.key,
        project,
        `bin:${id}:${index}`,
        base64(chunk),
      );
      const bytes = new TextEncoder().encode(JSON.stringify({ salt, ciphertext }));
      return { sha256: await sha256(bytes), body: base64(bytes) };
    }),
  );
}
