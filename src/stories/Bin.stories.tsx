import { createSignal } from 'solid-js';
import type { Meta, StoryObj } from 'storybook-solidjs-vite';
import type { BinEntry } from '../platform/projects/bin/types';
import { groupBatch } from '../platform/projects/bin/batch';
import { day } from '../platform/projects/bin/bin-fixtures';
import { BinError } from '../platform/projects/bin/errors';
import { batchItem, preflightBinBatch } from '../ui/bin/bin-batch';
import { BinBulkDialog } from '../ui/bin/BinBulkDialog';
import { BinView, type BinRow } from '../ui';

import { binCopy } from '../ui/bin/bin-copy';

const meta = { title: 'Projects/Bin', parameters: { layout: 'fullscreen' } } satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const now = Date.UTC(2026, 10, 27, 12);
/** Synthetic in-memory entries; no project data. */
function row(
  index: number,
  kind: BinEntry['entity']['kind'],
  name: string,
  path: string[],
  age: number,
  overrides: Partial<BinEntry> = {},
): BinRow {
  const deletionId = `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
  const projectId = '10000000-0000-4000-8000-000000000001';
  const entity =
    kind === 'project'
      ? { kind, projectId }
      : kind === 'object'
        ? { kind, projectId, objectId: deletionId }
        : { kind, projectId, objectId: deletionId, surfaceId: deletionId };
  const deletedAt = now - age * day;
  const recoverUntil = deletedAt + 30 * day;
  const entry: BinEntry = {
    deletionId,
    scope: 'local',
    organisationId: null,
    entity,
    state: 'retained',
    version: 1,
    deletedAt,
    deletedBy: null,
    recoverUntil,
    provisional: false,
    manifest: null,
    coverage: { included: [], missing: [], legacy: false },
    counts: { objects: 1, surfaces: 3, photos: 6 },
    sourceRevision: 1,
    operationId: deletionId,
    pending: null,
    ...overrides,
  };
  return {
    entry,
    counts: entry.counts,
    name,
    path,
    state: recoverUntil <= now ? 'expired' : 'recoverable',
    days: Math.max(0, Math.ceil((recoverUntil - now) / day)),
  };
}
const entries = [
  row(
    1,
    'surface',
    'North wall, upper register with a long localized name',
    ['Chapel restoration', 'Altar'],
    1,
  ),
  row(2, 'object', 'Altar', ['Chapel restoration'], 12),
  row(3, 'project', 'Manor staircase', [], 29),
  row(4, 'surface', 'Ceiling', ['Manor staircase', 'Hall'], 31),
];

const pending = (stage: 'queued' | 'dispatched' | 'conflict', failure?: 'quota_exceeded') => ({
  scope: 'hosted' as const,
  provisional: true,
  pending: { intent: 'trash' as const, operationId: 'op', stage, ...(failure ? { failure } : {}) },
});
const hostedRows = [
  row(5, 'surface', 'South wall', ['Chapel restoration', 'Altar'], 0, pending('queued')),
  row(6, 'object', 'Pulpit', ['Chapel restoration'], 0, pending('dispatched')),
  row(
    7,
    'surface',
    'Vault rib',
    ['Chapel restoration', 'Nave'],
    0,
    pending('conflict', 'quota_exceeded'),
  ),
  row(8, 'surface', 'Door panel', ['Chapel restoration', 'Door'], 2, { scope: 'hosted' }),
];

const limited: BinRow = {
  ...row(9, 'project', 'Manor staircase and painted ceiling', [], 14, { scope: 'hosted' }),
  path: undefined,
  limitedRecovery: true,
  metadataMissing: true,
  restoreDenied: 'incomplete_recovery',
};
const denied: BinRow = {
  ...row(10, 'object', 'Main altar', ['Chapel restoration'], 5, { scope: 'hosted' }),
  restoreDenied: 'hosting_unavailable',
  purgeDenied: 'forbidden',
};

function composition(
  rows: readonly BinRow[] | (() => readonly BinRow[]),
  catalog: Parameters<typeof BinView>[0]['catalog'] = 'ready',
  language: 'en' | 'hu' = 'en',
  initialView: 'list' | 'grid' = 'list',
  paused?: ReadonlySet<string>,
  trackPreviews = false,
): Story {
  return {
    render: () => {
      const [current, setCurrent] = createSignal(typeof rows === 'function' ? rows() : rows);
      const [status, setStatus] = createSignal(catalog);
      const [previewCalls, setPreviewCalls] = createSignal(0);
      const preview = async (item: BinRow) => {
        if (trackPreviews) setPreviewCalls((count) => count + 1);
        return item.entry.entity.kind === 'surface' ? { cover: '/photos/painted-plaster.png' } : {};
      };
      const change = async (action: 'restore' | 'purge', item: BinRow) => {
        setCurrent((all) => all.filter((row) => row !== item));
        return action === 'restore'
          ? binCopy[language].restored(item.name)
          : binCopy[language].purged(item.name);
      };
      const syncOnce = async (item: BinRow) => {
        setCurrent((all) =>
          all.map((row) =>
            row.entry.entity.projectId === item.entry.entity.projectId
              ? { ...row, entry: { ...row.entry, pending: null } }
              : row,
          ),
        );
      };
      return (
        <main class="cr-story-page" data-preview-calls={trackPreviews ? previewCalls() : undefined}>
          <header class="cr-story-title">
            <h1>{binCopy[language].title}</h1>
          </header>
          <BinView
            language={language}
            rows={current()}
            catalog={status()}
            online={status() !== 'offline'}
            paused={paused}
            initialView={initialView}
            loadPreview={preview}
            bulk={{
              preflight: (action, selected) =>
                preflightBinBatch(action, selected, current(), async () => []),
              executor: (action) => async (group) => {
                for (const item of group.effects) {
                  const currentItem = current().find(
                    (row) => row.entry.deletionId === item.deletionId,
                  );
                  if (currentItem) await change(action, currentItem);
                }
              },
            }}
            onRetry={() => setStatus('ready')}
            onChange={change}
            onSyncOnce={paused ? syncOnce : undefined}
          />
        </main>
      );
    },
  };
}

export const Entries = composition(entries);
export const Hungarian = composition(
  [
    {
      ...entries[0]!,
      name: 'A szentély északi falának felső, festett regisztere',
      path: ['A kápolna falképeinek restaurálása', 'A főoltár mögötti falszakasz'],
    },
    ...entries.slice(1),
  ],
  'ready',
  'hu',
  'grid',
);
export const SyncStates = composition(hostedRows);
export const PausedSync = composition(
  hostedRows.slice(0, 1),
  'ready',
  'en',
  'list',
  new Set([hostedRows[0]!.entry.entity.projectId]),
);
export const Empty = composition([]);
export const Loading = composition([], 'loading');
export const Expired = composition(entries.filter((item) => item.state === 'expired'));
export const LegacyIncomplete = composition([limited]);
export const Disconnected = composition([entries[0]!, hostedRows[0]!], 'offline');
export const Denied = composition([], 'denied');
export const DeniedActions = composition([denied]);
export const PartialCatalog = composition(entries.slice(0, 2), 'unavailable');

export const Selection = composition(entries);

export const Scale = composition(
  () =>
    Array.from({ length: 10_000 }, (_, index) =>
      row(
        index + 1,
        'surface',
        `${index % 100 === 99 ? 'Ochre' : 'Plaster'} ${String(index + 1).padStart(5, '0')}`,
        ['Chapel restoration', 'Altar'],
        1,
      ),
    ),
  'ready',
  'en',
  'list',
  undefined,
  true,
);

const sampleItems = entries.slice(0, 3).map((item, i) => ({
  ...batchItem(item),
  projectId: 'sample-' + i,
}));
const exampleGroups = groupBatch('restore', sampleItems, sampleItems);
function operationExample(running: boolean): Story {
  return {
    render: () => (
      <BinBulkDialog
        language="en"
        action="restore"
        scope="matching"
        items={sampleItems}
        plan={{ groups: exampleGroups, blocked: [] }}
        results={[
          { group: exampleGroups[0]!, status: 'succeeded' },
          {
            group: exampleGroups[1]!,
            status: running ? 'running' : 'failed',
            error: new BinError('forbidden'),
          },
          { group: exampleGroups[2]!, status: running ? 'waiting' : 'skipped' },
        ]}
        running={running}
        onClose={() => {}}
        onConfirm={() => {}}
        onRetry={() => {}}
        onCancel={() => {}}
        fallbackFocus={() => {}}
      />
    ),
  };
}
export const Progress = operationExample(true);
export const PartialResults = operationExample(false);
