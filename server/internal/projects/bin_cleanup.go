package projects

import (
	"context"

	"github.com/jackc/pgx/v5"
)

// Whole-project expiry follows project_deletions. Children whose own retention
// ends first are fenced and release their payloads here.
func cleanupBin(ctx context.Context, tx pgx.Tx) error {
	rows, err := tx.Query(ctx, `WITH due AS (
 SELECT deletion_id FROM bin_entries WHERE state='retained' AND entity_kind<>'project' AND recover_until<=clock_timestamp()
 ORDER BY recover_until,deletion_id LIMIT 100 FOR UPDATE SKIP LOCKED
), ended AS (
 UPDATE bin_entries e SET state='purged',purge_reason='expired',version=e.version+1 FROM due WHERE e.deletion_id=due.deletion_id
 RETURNING e.deletion_id,e.project_id,e.entity_id,e.version
), fenced AS (
 INSERT INTO bin_fences(project_id,entity_id,deletion_id,state,version,digest)
 SELECT project_id,entity_id,deletion_id,'purged',version,repeat('0',64) FROM ended ON CONFLICT DO NOTHING
)
SELECT deletion_id::text FROM ended`)
	if err != nil {
		return err
	}
	expired, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return err
	}
	if len(expired) > 0 {
		if _, err := tx.Exec(ctx, queueBinAssets, expired, binCollectionGrace); err != nil {
			return err
		}
		if err := releaseBinPayloads(ctx, tx, expired); err != nil {
			return err
		}
	}
	// Requested purges made with physical cleanup disabled keep their payloads and
	// pins until the worker is reenabled. Their collection jobs are already queued.
	rows, err = tx.Query(ctx, `SELECT e.deletion_id::text FROM bin_entries e WHERE e.state='purged' AND (
 EXISTS (SELECT 1 FROM bin_pins p WHERE p.deletion_id=e.deletion_id)
 OR EXISTS (SELECT 1 FROM bin_chunks c WHERE c.deletion_id=e.deletion_id))
 ORDER BY e.deletion_id LIMIT 100`)
	if err != nil {
		return err
	}
	pending, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return err
	}
	if len(pending) > 0 {
		if err := releaseBinPayloads(ctx, tx, pending); err != nil {
			return err
		}
	}
	_, err = tx.Exec(ctx, `DELETE FROM bin_chunks WHERE NOT committed AND staged_at<clock_timestamp()-interval '24 hours'`)
	return err
}

func releaseBinPayloads(ctx context.Context, tx pgx.Tx, ids []string) error {
	if _, err := tx.Exec(ctx, `DELETE FROM bin_chunks WHERE deletion_id=ANY($1::uuid[])`, ids); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, `DELETE FROM bin_pins WHERE deletion_id=ANY($1::uuid[])`, ids)
	return err
}
