import { afterEach, expect, it, vi } from 'vitest';
import { ids, t0 } from './bin-fixtures';
import { hostedRemote, sendHostedBinRequest } from './hosted-remote';

afterEach(() => vi.unstubAllGlobals());

it('keeps a writes-disabled 503 distinct from an unavailable server', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(Response.json({ error: 'bin_writes_disabled' }, { status: 503 })),
  );
  await expect(sendHostedBinRequest('/bin')).rejects.toMatchObject({
    code: 'bin_writes_disabled',
    detail: { status: 503 },
  });
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error: 'unavailable' }, { status: 503 }));
  await expect(sendHostedBinRequest('/bin')).rejects.toMatchObject({
    name: 'BinTransportError',
    status: 503,
  });
});

it('continues a 10,000-entry catalog below the initial head as new entries arrive', async () => {
  const entry = (index: number, deletedAt: number) => ({
    deletionId: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    deletedAt: new Date(deletedAt).toISOString(),
  });
  const initial = Array.from({ length: 10_000 }, (_, index) =>
    entry(10_000 - index, t0 - 1 - Math.floor(index / 100)),
  );
  const available = [...initial];
  const size = 73;
  let requests = 0;
  const fetch = vi.fn((path: string) => {
    const url = new URL(path, 'http://localhost');
    const cursor = url.searchParams.get('before');
    const asOf = t0 + requests;
    if (requests++) available.unshift(entry(10_000 + requests, asOf));
    const start = cursor
      ? available.findIndex((row) => `${row.deletedAt}|${row.deletionId}` < cursor)
      : 0;
    const entries = available.slice(start, start + size);
    const last = entries.at(-1)!;
    return Response.json({
      entries,
      next: start + size < available.length ? `${last.deletedAt}|${last.deletionId}` : null,
      asOf: new Date(asOf).toISOString(),
      writes: true,
    });
  });
  vi.stubGlobal('fetch', fetch);

  const actual = await hostedRemote(new AbortController().signal).catalog(ids.owner);
  expect(actual.map(({ deletionId }) => deletionId)).toEqual(initial.map((row) => row.deletionId));
  expect(new Set(actual.map(({ deletionId }) => deletionId)).size).toBe(10_000);
  expect(actual.every(({ deletedAt }) => Date.parse(deletedAt) < t0)).toBe(true);
  expect(requests).toBe(Math.ceil(initial.length / size));
});
