import { expect, it, vi } from 'vitest';
import {
  account,
  bin,
  entries,
  fake,
  hosted,
  local,
  trashNorth,
  useHostedFixture,
} from './hosted-bin-fixture';
import { hostedRemote } from './hosted-remote';
import { checkBinWrites } from './hosted-writes';

useHostedFixture();

const other = '33333333-3333-4333-8333-333333333333';
const remote = () => hostedRemote(fake.controller.signal);
const catalogs = () =>
  vi.mocked(fetch).mock.calls.filter(([path]) => String(path).includes('/organisations/'));

it('reuses the latest catalog across clients in one organisation and isolates another', async () => {
  await remote().catalog(account);
  expect(catalogs()).toHaveLength(1);
  await checkBinWrites(account, remote());
  await checkBinWrites(account, remote());
  expect(catalogs()).toHaveLength(1);
  fake.writes = false;
  await expect(checkBinWrites(other, remote())).rejects.toMatchObject({
    code: 'bin_writes_disabled',
  });
  expect(catalogs()).toHaveLength(2);
  await checkBinWrites(account, remote());
  expect(catalogs()).toHaveLength(2);
  await remote().catalogPage(account); // The newest response replaces the previous flag.
  await expect(checkBinWrites(account, remote())).rejects.toMatchObject({
    code: 'bin_writes_disabled',
  });
  expect(catalogs()).toHaveLength(3);
});

it('refreshes an expired flag and permits writes again after the short lifetime', async () => {
  const now = vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
  fake.writes = false;
  await expect(checkBinWrites(account, remote())).rejects.toMatchObject({
    code: 'bin_writes_disabled',
  });
  fake.writes = true;
  now.mockReturnValue(1_800_000_029_999);
  await expect(checkBinWrites(account, remote())).rejects.toMatchObject({
    code: 'bin_writes_disabled',
  });
  expect(catalogs()).toHaveLength(1);
  now.mockReturnValue(1_800_000_030_000);
  await checkBinWrites(account, remote());
  expect(catalogs()).toHaveLength(2);
});

it('stops a hosted child deletion before changing either copy when a cached flag is off', async () => {
  const project = await hosted(undefined, account);
  fake.writes = false;
  await remote().catalog(account);
  await expect(trashNorth(project)).rejects.toMatchObject({ code: 'bin_writes_disabled' });
  expect(catalogs()).toHaveLength(1);
  expect(await local()).toEqual(project);
  expect(await entries()).toEqual([]);
  expect(fake.commands).toEqual([]);
});

it('refreshes the flag and preserves the reason when writes stop with a 503 during dispatch', async () => {
  const project = await hosted(undefined, account);
  await trashNorth(project);
  expect(catalogs()).toHaveLength(1);
  fake.writes = false;
  await bin().dispatch('csrf');
  expect(catalogs()).toHaveLength(2);
  await expect(checkBinWrites(account, remote())).rejects.toMatchObject({
    code: 'bin_writes_disabled',
  });
  expect(catalogs()).toHaveLength(2);
  expect((await entries())[0]).toMatchObject({ pending: { failure: 'bin_writes_disabled' } });
});

it('continues to allow the local outbox when a catalog refresh is unavailable', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 503 })));
  await checkBinWrites(account, remote());
});
