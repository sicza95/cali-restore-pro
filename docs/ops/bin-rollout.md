# Bin rollout and rollback

Scope: releasing the Bin (issues #139 to #146) on a single-host Compose deployment, following the [runbook](runbook.md). Also covers rolling back without losing recovery data, and how operational retention differs from what people can recover in the app.

## Switches

Two server settings, read by both `serve` and `worker`. Each takes `on` (the default) or `off`. Any other value fails the configuration check.

| Variable               | `off` means                                                                                                                                                                                                                                                                                                         |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BIN_WRITES`           | No new Bin entries. Trash, restore commands that create retained splits, and recovery-chunk staging return `bin_writes_disabled` (HTTP 503), and the catalog reports `writes: false`. The catalog, details, payload reads, operation lookup, restores without splits and requested permanent deletion keep working. |
| `BIN_PHYSICAL_CLEANUP` | The worker deletes no Bin data. It skips expiry cleanup of child entries and photo collection, and it does not purge any project that has Bin entries or queued collections. Projects with no Bin data keep the existing purge. Recovery deadlines are still enforced on every read and command.                    |

A switch never drops schema or payloads. Turning `BIN_PHYSICAL_CLEANUP` back on resumes collection from the durable queue.

## Ordered rollout

The schema only moves forward: an older binary refuses a newer schema (see [Upgrade](runbook.md#upgrade)). So the Bin release ships readers, policies, workers and the writer protocol gate together with its additive migrations (0035 to 0039). It then turns on new writes only after verification.

1. **Preflight.** Take and verify an operational backup and keep the archive id. Read `server/migrations/0035_bin.sql` to `0039_revision_asset_references.sql`. All of them are additive: new tables and columns, indexes, grants and one floor backfill. Migration 0039 leaves existing heads' asset references unknown; it does not infer them from encrypted content.
2. **Deploy with writes and cleanup off.** Set `BIN_WRITES=off` and `BIN_PHYSICAL_CLEANUP=off` in the deployment environment. Run `docker compose run --rm --no-deps worker check-config`, then `IMAGE_TAG=<release> docker compose up -d --wait`. Migrations run first. Readers, the purpose-scoped Bin authorizer, the legacy adapter, the writer protocol gate (`binWriterProtocol`) and the worker are all live. Nothing writes new-format data yet.
3. **Verify legacy recovery.** Every hosted project deletion from before the Bin appears in the organisation's Bin through the adapter. It is marked as limited recovery, with its deadline and stored byte total. It restores before its deadline and refuses after it. No child rows are invented for old object or surface deletions.
4. **Synthetic verification.** On a disposable stack built from the same image, run the Bin suites: Go tests on PostgreSQL, `npx vitest run`, and the live `tests-platform/bin-hosted*.spec.ts` specs.
5. **Canary.** Turn on `BIN_WRITES=on` (still with cleanup off) for the canary deployment or test organisation. Delete, restore after a restart, and permanently delete one synthetic project, object and surface, including a photo shared by two surfaces. Confirm each entry survives an app and worker restart.
6. **Enable cleanup.** Set `BIN_PHYSICAL_CLEANUP=on`. Watch one worker cycle: expired entries become purged, queued collections tombstone only unreferenced photos, and the referenced ones stay committed.
7. **Enable for everyone.** Keep `BIN_WRITES=on` everywhere. Record the evidence (release, date, checks) in the milestone evidence.

## Rollback

Rolling back means turning switches off, not deploying a pre-Bin binary. A pre-Bin writer or garbage collector must never run over new-format data: it does not understand manifests, pins or fences, and it could delete recovery payloads.

1. Set `BIN_WRITES=off` and `BIN_PHYSICAL_CLEANUP=off`, then run `docker compose up -d --wait`. Migrations do nothing on the same release.
2. Check that the catalog still lists every retained entry (including legacy ones), that details and payloads still read, and that a restore before the deadline still works.
3. Fix forward. Turn writes back on only after repeating steps 4 to 6 above.
4. When in doubt, keep payloads: leave cleanup off until the cause is understood. Deadlines are still enforced, so expired entries are not restorable while cleanup is paused.

If a migration itself is faulty, follow the runbook's restore-into-a-fresh-project route from the pre-upgrade backup. Do not hand-edit or drop Bin tables.

## Operational retention and user-visible recovery

These are separate, and the app never presents one as the other.

- **User-visible recovery.** A Bin entry can be restored until its `recoverUntil`, which is 30 days from when the server accepted the deletion. A forced account deletion can make that deadline shorter, and the shorter one wins, including for child entries in that project. The deadline is checked on every catalog, detail, payload and command request, whether or not the worker has run. Local-only entries use the device clock.
- **Physical cleanup.** After expiry or permanent deletion, the worker removes recovery chunks and fences the identity. Photos are deleted only when a trash declared them exclusive, no retained entry pins them, and the current head explicitly declares that it does not reference them. Each new client revision declares its asset IDs alongside the encrypted graph; the server validates that the IDs belong to committed or unexpired staged files in that project. Later unrelated edits no longer invalidate collection. A current reference, missing head or absent declaration keeps the photo and logs `bin_collection_referenced_or_unknown`. Old clients and older rows remain safe: omitted or null references mean unknown, while an empty list explicitly declares no assets. Collection waits at least one hour and is postponed while lifecycle uploads are staged or the whole project is in deletion. It also stops if a restore made the photo live again. Reference checks, the tombstone and queue removal share one transaction under the lifecycle write lock; expired-file cleanup then removes bytes and can safely retry. Legacy pins and unclassified references are never collected.
- **Operational retention.** Operational archives hold committed encrypted objects for up to 60 days, and deleted content expires from every backup path within 90 days of deletion (see [M-07 deletion and retention](../milestones/m07-deletion-retention.md)). Archives exclude tombstoned photos and expired trash. Restoring an archive runs against the current database authority, so current terminal fences and purges are reapplied before data is served: object bytes without a committed row are removed during verification.
- **Exports.** Ordinary project exports exclude the Bin. An explicit Include Bin export (`CRPROJ03`) carries local Bin entries with their original deadlines. Permanently deleting an entry in the Bin does not erase independent exports or other devices' disconnected copies.

## Rehearsal evidence

See [Bin B08 rollback rehearsal](../evidence/bin-b08-rollback.md).
