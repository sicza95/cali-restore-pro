import type { DeletionStatus, LookupProjectDeletionOperationData } from '../../api';
import { assertID } from '../../vault/file-format';
import { BinTransportError, sendHostedBinRequest } from './hosted-remote';

type Options = { operationId?: string; signal?: AbortSignal };
type DeletionAction = LookupProjectDeletionOperationData['query']['action'];

async function readStatus(response: Response, signal?: AbortSignal): Promise<DeletionStatus> {
  try {
    return (await response.json()) as DeletionStatus;
  } catch (cause) {
    signal?.throwIfAborted();
    throw Object.assign(new BinTransportError(response.status), { cause });
  }
}

async function changeDeletion(
  project: string,
  csrf: string,
  action: DeletionAction,
  { operationId = crypto.randomUUID(), signal }: Options,
): Promise<DeletionStatus> {
  assertID(project);
  assertID(operationId);
  const path = `/api/v1/hosted-projects/${project}/deletion`;
  const post = async () => {
    const response = await sendHostedBinRequest(path, signal, {
      method: 'POST',
      csrf,
      body: { action, confirm: true, operationId },
    });
    return readStatus(response, signal);
  };
  try {
    return await post();
  } catch (error) {
    if (!(error instanceof BinTransportError)) throw error;
  }
  const query = new URLSearchParams({ action });
  const receipt = await sendHostedBinRequest(`${path}/operations/${operationId}?${query}`, signal);
  return receipt.status === 204 ? post() : readStatus(receipt, signal);
}

export function legacyProjectDeletion(project: string, csrf: string, options: Options = {}) {
  return changeDeletion(project, csrf, 'delete', options);
}
