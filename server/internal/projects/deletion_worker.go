package projects

import (
	"context"
	"errors"
	"os"
	"path/filepath"

	"github.com/jackc/pgx/v5"
	"github.com/sicza95/cali-restore-pro/server/internal/httpjson"
	"github.com/sicza95/cali-restore-pro/server/internal/identity"
	"github.com/sicza95/cali-restore-pro/server/internal/objectstore"
)

// The record and file rows survive a failed purge. Bytes are removed before
// the commit and retries tolerate any directories already removed.
func (s *Service) PurgeDeleted(ctx context.Context, root string) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(context.Background())
	if _, err := tx.Exec(ctx, lifecycleWriteLock); err != nil {
		return err
	}
	if err := purgeUnhostedFile(ctx, tx, root); err != nil {
		return err
	}
	if err := purgeProject(ctx, tx, root, s.bin.Collection); err != nil {
		return err
	}
	if s.bin.Collection {
		if err := cleanupBin(ctx, tx); err != nil {
			return err
		}
		if err := collectBinAssets(ctx, tx); err != nil {
			return err
		}
	}
	if _, err := tx.Exec(ctx, `WITH due AS (
 SELECT d.id FROM account_deletions d WHERE purged_at IS NULL AND recover_until<=clock_timestamp()
 AND NOT EXISTS (SELECT 1 FROM project_owners o WHERE o.account_id=d.id)
 ORDER BY recover_until,id LIMIT 1
 ), removed AS (
 DELETE FROM accounts WHERE id IN (SELECT id FROM due) AND state='pending_deletion' RETURNING id
 )
 UPDATE account_deletions SET purged_at=clock_timestamp() WHERE id IN (SELECT id FROM removed)`); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM sharing_identities k
 WHERE NOT EXISTS (SELECT 1 FROM accounts a WHERE a.id=k.account_id)
 AND NOT EXISTS (SELECT 1 FROM invitation_grants g WHERE g.sender_id=k.account_id)
 AND NOT EXISTS (SELECT 1 FROM invitation_scope_grants g WHERE g.sender_id=k.account_id)
 AND NOT EXISTS (SELECT 1 FROM invitation_checkpoint_grants g WHERE g.sender_id=k.account_id)`); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// Cleanup after hosting removal never runs before the metadata commit.
func purgeUnhostedFile(ctx context.Context, tx pgx.Tx, root string) error {
	var id string
	err := tx.QueryRow(ctx, `SELECT id::text FROM hosting_removed_files ORDER BY removed_at,id LIMIT 1 FOR UPDATE SKIP LOCKED`).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	if !httpjson.UUID(id) {
		return identity.ErrInvalid
	}
	if err := os.RemoveAll(filepath.Join(root, id)); err != nil {
		return err
	}
	if err := objectstore.SyncDir(root); err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `DELETE FROM hosting_removed_files WHERE id=$1`, id)
	return err
}

const dueProjectPurge = `SELECT d.id FROM project_deletions d WHERE d.purged_at IS NULL AND d.recover_until<=clock_timestamp()
 AND ($1 OR (
  NOT EXISTS (SELECT 1 FROM bin_entries e WHERE e.project_id=d.id)
  AND NOT EXISTS (SELECT 1 FROM bin_collections c WHERE c.project_id=d.id)
 ))`

func purgeProject(ctx context.Context, tx pgx.Tx, root string, binCollection bool) error {
	var id string
	err := tx.QueryRow(ctx, dueProjectPurge+` ORDER BY d.recover_until,d.id LIMIT 1`, binCollection).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	rows, err := tx.Query(ctx, `SELECT id::text FROM encrypted_files WHERE project_id=$1 FOR UPDATE`, id)
	if err != nil {
		return err
	}
	files, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return err
	}
	for _, file := range files {
		if err := ctx.Err(); err != nil {
			return err
		}
		if !httpjson.UUID(file) {
			return identity.ErrInvalid
		}
		if err := os.RemoveAll(filepath.Join(root, file)); err != nil {
			return err
		}
	}
	if len(files) > 0 {
		if err := objectstore.SyncDir(root); err != nil {
			return err
		}
	}
	if _, err := tx.Exec(ctx, `DELETE FROM hosted_projects WHERE id=$1`, id); err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `UPDATE project_deletions SET purged_at=clock_timestamp() WHERE id=$1`, id)
	return err
}
