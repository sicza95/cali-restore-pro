package projects

import (
	"context"
	"errors"
	"log/slog"

	"github.com/jackc/pgx/v5"
)

// PostgreSQL interval used for both the initial grace period and lease retries.
const binCollectionGrace = "1 hour"

const queueBinAssets = `INSERT INTO bin_collections(asset_id,project_id,deletion_id,committed_revision,not_before)
 SELECT p.asset_id,e.project_id,e.deletion_id,e.committed_revision,clock_timestamp()+$2::interval
 FROM bin_pins p JOIN bin_entries e ON e.deletion_id=p.deletion_id
 WHERE e.deletion_id=ANY($1::uuid[]) AND e.entity_kind<>'project' AND p.exclusive AND e.committed_revision IS NOT NULL
 ON CONFLICT (asset_id) DO NOTHING`

func (a fileAccess) invalidateBinCollections(ctx context.Context, deletion string) error {
	// S1 and S2 share photo P. Trashing S1 leaves P live; later trashing S2 makes
	// P exclusive. Restoring S1 makes P live again, so purging S2 must keep P.
	if _, err := a.tx.Exec(ctx, `DELETE FROM bin_collections c USING bin_pins p
 WHERE p.deletion_id=$1 AND c.asset_id=p.asset_id`, deletion); err != nil {
		return err
	}
	_, err := a.tx.Exec(ctx, `UPDATE bin_pins p SET exclusive=false
 FROM bin_pins restored, bin_entries e
 WHERE restored.deletion_id=$1 AND p.asset_id=restored.asset_id AND p.deletion_id<>$1
 AND e.deletion_id=p.deletion_id AND e.state='retained' AND p.exclusive`, deletion)
	return err
}

// collectBinAssets processes one due job under the lifecycle write lock.
//
// An exclusive claim was computed by the client against the head its trash
// committed. The server cannot read later heads, and any later revision may
// reference the photo again: a device publishing its own copy after a sync
// conflict, a cover or logo pointing at an existing attachment, a rebased
// offline change. So a job is honoured only while the project head is still
// that revision. Otherwise the job is dropped and the photo stays committed;
// an unreferenced photo kept this way costs storage, never data.
func collectBinAssets(ctx context.Context, tx pgx.Tx) error {
	var asset, project string
	var committed int
	err := tx.QueryRow(ctx, `SELECT asset_id,project_id,committed_revision FROM bin_collections
 WHERE not_before<=clock_timestamp() ORDER BY not_before,asset_id LIMIT 1 FOR UPDATE SKIP LOCKED`).Scan(&asset, &project, &committed)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	var current, eligible, leased bool
	// Revision writes hold the shared lifecycle lock, so the head cannot move
	// between this check and the tombstone.
	err = tx.QueryRow(ctx, `SELECT
 EXISTS (SELECT 1 FROM project_revision_heads WHERE project_id=$2 AND revision=$3),
 EXISTS (SELECT 1 FROM encrypted_files WHERE id=$1 AND project_id=$2 AND state='committed')
 AND NOT EXISTS (SELECT 1 FROM bin_pins p JOIN bin_entries e ON e.deletion_id=p.deletion_id
  WHERE p.asset_id=$1 AND e.state='retained')
 AND NOT EXISTS (SELECT 1 FROM invitation_originals WHERE file_id=$1)
 AND NOT EXISTS (SELECT 1 FROM retired_originals WHERE file_id=$1),
 EXISTS (SELECT 1 FROM bin_chunks WHERE project_id=$2 AND NOT committed)
 OR EXISTS (SELECT 1 FROM project_deletions WHERE id=$2 AND purged_at IS NULL)`, asset, project, committed).Scan(&current, &eligible, &leased)
	if err != nil {
		return err
	}
	if !current {
		slog.Info("bin collection kept a photo: project head moved past its trash",
			"event", "bin_collection_superseded", "project", project, "asset", asset, "trash_revision", committed)
	}
	if current && eligible {
		if leased {
			_, err := tx.Exec(ctx, `UPDATE bin_collections SET not_before=clock_timestamp()+$2::interval,attempts=attempts+1
 WHERE asset_id=$1`, asset, binCollectionGrace)
			return err
		}
		// Commit the tombstone before touching bytes. New pins require a committed
		// file, and CleanExpiredFiles keeps the cancelled row until byte removal
		// succeeds. Rolling back here leaves both the committed file and its job.
		if _, err := tx.Exec(ctx, `UPDATE encrypted_files SET state='cancelled',expires_at=clock_timestamp()
 WHERE id=$1 AND project_id=$2 AND state='committed'`, asset, project); err != nil {
			return err
		}
	}
	_, err = tx.Exec(ctx, `DELETE FROM bin_collections WHERE asset_id=$1`, asset)
	return err
}
