# Bin B08 rollback rehearsal

Issue #146. On 2026-11-29 the rollback in the [Bin rollout guide](../ops/bin-rollout.md#rollback) was rehearsed on a disposable Compose stack. The stack was built from branch `bin/b08-release` at `86c644f` (project `calirestore-qa-b08`, port 18120, development mode) and removed afterwards with `docker compose -p calirestore-qa-b08 --profile dev down -v`. All data was synthetic and seeded directly in PostgreSQL:

- one admin account with a session;
- a hosted project with two committed photo rows;
- a pre-Bin legacy project deletion;
- an expired object entry that pins photo A exclusively and photo B;
- a recoverable object entry that pins photo B non-exclusively.

This rehearses the switches against the real binary, migrations and worker. It is not a canary, and the served `calirestore-ux` stack was not touched.

| Step                                                                        | Observed                                                                                                                                                                                                                                                                                   |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Deploy, migrations 0001 to 0038                                             | App and worker became healthy, and the latest migration was `0038_bin_collection.sql`.                                                                                                                                                                                                     |
| Restart app and worker with `BIN_WRITES=off`, `BIN_PHYSICAL_CLEANUP=off`    | Both became healthy. The catalog returned `writes: false` and listed the legacy deletion (restorable), the recoverable entry (restorable) and the expired entry, which was refused as `expired` before any worker cleanup. Staging a chunk returned `503 {"error":"bin_writes_disabled"}`. |
| Wait 30 s or more (several worker passes)                                   | Nothing was deleted: both entries were retained, with 2 chunks, 3 pins, no queued collections and both photos committed.                                                                                                                                                                   |
| `BIN_WRITES=maybe` with `worker check-config`                               | The configuration check failed.                                                                                                                                                                                                                                                            |
| Restart with both switches `on`                                             | The expired entry became `purged`, its chunk and pins were released, and both photos were queued. The catalog returned `writes: true`.                                                                                                                                                     |
| Move both collection jobs past their grace (`not_before`) and wait one pass | Photo A was tombstoned and removed by the expired-file cleanup. Photo B stayed committed because the retained entry still pins it. The recoverable entry was untouched.                                                                                                                    |
| Schema                                                                      | The schema-only `pg_dump` digest was identical before turning the switches off, after turning them off and after turning them back on (`788dc623…`). Nothing was dropped.                                                                                                                  |

In an earlier attempt on the same stack, the worker was still running with cleanup on while data was being seeded. It purged the expired entry before the switches were turned off, so the stack was seeded again under `off`. This shows why the guide turns the switches off before an incident is investigated.

This rehearsal predates the head-revision check on collection (migration 0038 gained `committed_revision`, so the schema digest above belongs to `86c644f`). Entries seeded the same way have no `committed_revision`, so the current binary would not queue photo A at all. Collection now requires the project head to still be the revision the claiming trash committed, which `TestPostgresBinCollectionKeepsPhotoAfterLaterRevision` covers. The rehearsal must be repeated on the release build.

Restore and requested purge while writes are off are covered by `TestPostgresBinWritesSwitch`. Preservation of payloads while cleanup is off, and collection once it is on again, are covered by `TestPostgresBinPhysicalCleanupSwitch`. Both tests run on disposable PostgreSQL.
