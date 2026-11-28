package projects

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

// legacyVersion numbers legacy deletions of one project: each restore or purge leaves a fence
// under the project ID, so a later deletion of the same project gets a higher version and a
// command for an earlier one is stale.
const legacyVersion = `coalesce((SELECT f.version FROM bin_fences f WHERE f.project_id=d.id AND f.entity_id=d.id AND f.deletion_id=d.id),0)+1`
const legacyBinDeletion = `d.purged_at IS NULL AND NOT EXISTS (
 SELECT 1 FROM bin_entries e WHERE e.project_id=d.id AND e.entity_kind='project'
 AND (e.state='retained' OR (e.state='purged' AND e.deleted_at=d.deleted_at)))`

// lockLegacyProject locks a whole-project deletion from before the Bin, which the catalog lists
// with the project ID as its deletion ID. It has no bin_entries row: the hosted head and files
// stayed in place, so restore only lifts the deletion gate and purge only moves the deadline
// the deletion worker acts on.
func (a fileAccess) lockLegacyProject(ctx context.Context, project string) (binRow, error) {
	row := binRow{id: project, kind: "project", entity: project, legacy: true, projectDeleted: true}
	row.facts = binEntryFacts{state: binRetained, coverageGap: true, legacyCoverage: true}
	err := a.tx.QueryRow(ctx, `SELECT d.recover_until,d.forced_account_id IS NOT NULL,`+legacyVersion+`
 FROM project_deletions d WHERE d.id=$1 AND `+legacyBinDeletion+` FOR UPDATE OF d`, project).
		Scan(&row.facts.recoverUntil, &row.facts.forcedDeletion, &row.facts.version)
	return row, err
}

// Legacy deletions have no Bin payload. Report expiry to authorized callers
// even though a pre-Bin deletion never had a manifest or chunks.
func (a fileAccess) legacyBinPayload(ctx context.Context, project string) error {
	var deadline time.Time
	err := a.tx.QueryRow(ctx, `SELECT d.recover_until FROM project_deletions d WHERE d.id=$1 AND `+legacyBinDeletion, project).
		Scan(&deadline)
	if errors.Is(err, pgx.ErrNoRows) {
		return errFileMissing
	}
	if err != nil {
		return err
	}
	if _, err := a.binManager(ctx, project); err != nil {
		return err
	}
	now, err := a.now(ctx)
	if err != nil {
		return err
	}
	if err := binPayloadAvailable(binRetained, deadline, now); err != nil {
		return err
	}
	return errFileMissing
}
