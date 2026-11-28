import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeletionStatus } from '../../api';
import { BinError } from './errors';
import { BinTransportError } from './hosted-remote';
import { legacyProjectDeletion } from './legacy-deletion';

const project = 'c0ffee00-0000-4000-8000-000000000001';
const operationId = 'c0ffee00-0000-4000-8000-000000000002';
const path = `/api/v1/hosted-projects/${project}/deletion`;
const lookup = `${path}/operations/${operationId}?action=delete`;
const status: DeletionStatus = {
  id: project,
  recoverUntil: '2026-12-28T12:00:00Z',
  backupExpiresAt: '2027-02-26T12:00:00Z',
};
const fetchMock = vi.fn<typeof fetch>();
const deleteProject = () => legacyProjectDeletion(project, 'csrf', { operationId });

describe('legacy project deletion', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('posts a confirmed deletion and returns its status', async () => {
    fetchMock.mockResolvedValueOnce(Response.json(status));
    const signal = new AbortController().signal;

    await expect(legacyProjectDeletion(project, 'csrf', { signal })).resolves.toEqual(status);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      path,
      expect.objectContaining({
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': 'csrf' },
        cache: 'no-store',
        redirect: 'error',
        signal,
      }),
    );
    expect(JSON.parse(fetchMock.mock.calls[0][1]!.body as string)).toEqual({
      action: 'delete',
      confirm: true,
      operationId: expect.stringMatching(/^[0-9a-f-]{36}$/),
    });
  });

  it.each([0, 429, 503])('returns the stored receipt after transport failure %s', async (code) => {
    if (code)
      fetchMock.mockResolvedValueOnce(Response.json({ error: 'forbidden' }, { status: code }));
    else fetchMock.mockRejectedValueOnce(new TypeError('Connection lost'));
    fetchMock.mockResolvedValueOnce(Response.json(status));

    await expect(deleteProject()).resolves.toEqual(status);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      lookup,
      expect.objectContaining({ method: 'GET', cache: 'no-store', redirect: 'error' }),
    );
  });

  it('posts once more with the same operation ID when there is no receipt', async () => {
    fetchMock
      .mockRejectedValueOnce(new TypeError('Connection lost'))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(Response.json(status));

    await expect(deleteProject()).resolves.toEqual(status);
    expect(fetchMock.mock.calls.map(([url, init]) => [url, init?.method])).toEqual([
      [path, 'POST'],
      [lookup, 'GET'],
      [path, 'POST'],
    ]);
    const body = JSON.stringify({ action: 'delete', confirm: true, operationId });
    expect(fetchMock.mock.calls[0][1]?.body).toBe(body);
    expect(fetchMock.mock.calls[2][1]?.body).toBe(body);
  });

  it('leaves the outcome unknown when lookup also fails', async () => {
    fetchMock.mockRejectedValue(new TypeError('Connection lost'));

    await expect(deleteProject()).rejects.toBeInstanceOf(BinTransportError);
    expect(fetchMock.mock.calls.map(([url, init]) => [url, init?.method])).toEqual([
      [path, 'POST'],
      [lookup, 'GET'],
    ]);
  });

  it.each([false, true])('reports a typed digest mismatch (lookup: %s)', async (duringLookup) => {
    if (duringLookup) fetchMock.mockRejectedValueOnce(new TypeError('Connection lost'));
    fetchMock.mockResolvedValueOnce(Response.json({ error: 'digest_mismatch' }, { status: 409 }));

    const result = deleteProject();
    await expect(result).rejects.toBeInstanceOf(BinError);
    await expect(result).rejects.toMatchObject({ code: 'digest_mismatch' });
    expect(fetchMock).toHaveBeenCalledTimes(duringLookup ? 2 : 1);
  });
});
