import { expect, it } from 'vitest';
import { importCode, newCode } from '../vault/crypto';
import { setCover } from './browser/mutations';
import { newProject } from './projects';
import { sealProjectRevision } from './revision-assets';
import { openRevision } from './revisions';

const epoch = '22222222-2222-4222-8222-222222222222';
const attachment = '33333333-3333-4333-8333-333333333333';
const dedicated = '44444444-4444-4444-8444-444444444444';
const logo = '55555555-5555-4555-8555-555555555555';

it('declares the exact graph assets, including unused dedicated assets and cover reuse', async () => {
  const key = { epoch, key: await importCode(newCode()) };
  const project = newProject('Chapel', 'Wall', 'North', 'EUR');
  const surface = project.objects[0]!.surfaces[0]!;
  surface.images = [{ id: attachment, role: 'mapping' }];
  project.assets = [
    { id: dedicated, purpose: 'cover' },
    { id: logo, purpose: 'branding' },
  ];
  project.overrides = { branding: { logo: { assetId: logo } } };
  const covered = setCover(project, { kind: 'project' }, attachment);
  const text = JSON.stringify(covered);
  const write = await sealProjectRevision(project.id, { epoch, head: null }, key, text);
  expect(write.referencedAssets).toEqual([attachment, dedicated, logo]);
  expect(await openRevision(project.id, { ...write, revision: 1 }, key)).toBe(text);
  // Later unrelated edits preserve references, including the reused cover.
  covered.name = 'Renamed chapel';
  const again = await sealProjectRevision(
    project.id,
    { epoch, head: { revision: 1 } },
    key,
    JSON.stringify(covered),
  );
  expect(again.referencedAssets).toEqual([attachment, dedicated, logo]);
});

it('declares an explicit empty set for a graph without assets', async () => {
  const project = newProject('Empty', 'Object', 'Surface', 'EUR');
  const key = { epoch, key: await importCode(newCode()) };
  const write = await sealProjectRevision(
    project.id,
    { epoch, head: null },
    key,
    JSON.stringify(project),
  );
  expect(JSON.parse(JSON.stringify(write))).toHaveProperty('referencedAssets', []);
});
