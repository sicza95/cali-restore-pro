package projects

import (
	"context"
	"errors"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"
)

type binRow struct {
	id, kind, entity string
	facts            binEntryFacts
	projectDeleted   bool
	// legacy marks a pre-Bin project deletion that has no bin_entries row.
	legacy bool
}

// binFinish restores or purges entries of one project at their expected versions.
func (a fileAccess) binFinish(ctx context.Context, project string, cmd binCommand, actor binActor, outcome *binOutcome, now time.Time) error {
	ids := slices.Clone(cmd.DeletionIDs)
	slices.Sort(ids)
	if len(ids) == 0 || len(ids) > 100 {
		return errBinIncomplete
	}
	action := binRestore
	if cmd.Intent == "purge" {
		action = binPurge
	}
	if cmd.ExpectedVersions == nil {
		cmd.ExpectedVersions = map[string]int64{}
	}
	rows, err := a.lockBinEntries(ctx, project, ids)
	if err != nil {
		return err
	}
	whole, child, behindDeletion := false, false, false
	for _, row := range rows {
		if err := authorizeBin(row.facts, actor, action, now); err != nil {
			return err
		}
		whole = whole || row.kind == "project"
		child = child || row.kind != "project"
		behindDeletion = behindDeletion || row.projectDeleted
	}
	if action == binRestore && child {
		if behindDeletion && !whole {
			return errBinNotRetained
		}
		if cmd.Head == nil {
			return errBinIncomplete
		}
	}
	if action == binPurge && whole {
		// A project purge ends every other retained entry of that project as well.
		extra, err := a.tx.Query(ctx, `SELECT deletion_id::text FROM bin_entries WHERE project_id=$1 AND state='retained' AND NOT deletion_id=ANY($2::uuid[]) ORDER BY deletion_id`, project, ids)
		if err != nil {
			return err
		}
		cascaded, err := pgx.CollectRows(extra, pgx.RowTo[string])
		if err != nil {
			return err
		}
		more, err := a.lockBinEntries(ctx, project, cascaded)
		if err != nil {
			return err
		}
		if cmd.ExpectedCascade != nil && len(cmd.ExpectedCascade) != len(more) {
			return errBinStale
		}
		for _, row := range more {
			if cmd.ExpectedCascade != nil && cmd.ExpectedCascade[row.id] != row.facts.version {
				return errBinStale
			}
			cmd.ExpectedVersions[row.id] = row.facts.version
		}
		rows = append(rows, more...)
		outcome.Cascaded = cascaded
	}
	if cmd.ExpectedCascade != nil && (action != binPurge || !whole) {
		return errBinIncomplete
	}
	var purged []string
	for _, row := range rows {
		next, err := transitionBin(row.facts, action, cmd.ExpectedVersions[row.id], now)
		if err != nil {
			return err
		}
		reason := any(nil)
		if next.state == binPurged {
			purged = append(purged, row.id)
			reason = "requested"
			if slices.Contains(outcome.Cascaded, row.id) {
				reason = "project_purged"
			}
		}
		if !row.legacy {
			if _, err := a.tx.Exec(ctx, `UPDATE bin_entries SET state=$2,version=$3,purge_reason=$4 WHERE deletion_id=$1`, row.id, next.state, next.version, reason); err != nil {
				return err
			}
		}
		fence := `INSERT INTO bin_fences(project_id,entity_id,deletion_id,state,version,digest) VALUES($1,$2,$3,$4,$5,$6)`
		if row.legacy {
			// Legacy deletions of one project share the project ID; the fence keeps the latest.
			fence += ` ON CONFLICT (project_id,entity_id,deletion_id) DO UPDATE SET state=excluded.state,version=excluded.version,digest=excluded.digest,created_at=clock_timestamp()`
		}
		if _, err := a.tx.Exec(ctx, fence, project, row.entity, row.id, next.state, next.version, cmd.Digest); err != nil {
			return err
		}
		if action == binRestore {
			if err := a.invalidateBinCollections(ctx, row.id); err != nil {
				return err
			}
		}
		outcome.Versions[row.id] = next.version
	}
	if len(purged) > 0 {
		if _, err := a.tx.Exec(ctx, queueBinAssets, purged, binCollectionGrace); err != nil {
			return err
		}
	}
	switch {
	case whole && action == binRestore:
		tag, err := a.tx.Exec(ctx, `DELETE FROM project_deletions WHERE id=$1 AND recover_until>clock_timestamp() AND purged_at IS NULL AND forced_account_id IS NULL`, project)
		if err == nil && tag.RowsAffected() == 0 {
			err = errBinExpired
		}
		if err != nil {
			return err
		}
	case whole:
		// The existing deletion worker physically removes the project after this deadline.
		if _, err := a.tx.Exec(ctx, `UPDATE project_deletions SET recover_until=least(recover_until,clock_timestamp()) WHERE id=$1`, project); err != nil {
			return err
		}
	}
	if cmd.Head != nil {
		if err := a.requireLiveProject(ctx, project); err != nil {
			return err
		}
		state, err := a.revisionHead(ctx, project, cmd.Head, true)
		if errors.Is(err, errRevisionConflict) || errors.Is(err, errRevisionEpoch) {
			return errBinStale
		}
		if err != nil {
			return err
		}
		outcome.Head = state.Head
	}
	if len(cmd.Splits) != 0 {
		if err := a.createBinSplits(ctx, project, cmd, rows, outcome); err != nil {
			return err
		}
	}
	if action == binRestore || a.bin.Collection {
		return releaseBinPayloads(ctx, a.tx, append(ids, outcome.Cascaded...))
	}
	return nil
}

// lockBinEntries locks entries in ascending deletion ID order (the documented lock order).
func (a fileAccess) lockBinEntries(ctx context.Context, project string, ids []string) ([]binRow, error) {
	result := make([]binRow, 0, len(ids))
	for _, id := range ids {
		var row binRow
		row.id = id
		err := a.tx.QueryRow(ctx, `SELECT e.entity_kind,e.entity_id::text,e.state,e.version,`+binEffectiveDeadline+`,
 cardinality(e.coverage_missing)>0,e.coverage_legacy,d.id IS NOT NULL,d.forced_account_id IS NOT NULL
 FROM bin_entries e`+binDeletionJoin+` WHERE e.deletion_id=$1 AND e.project_id=$2 FOR UPDATE OF e`, id, project).
			Scan(&row.kind, &row.entity, &row.facts.state, &row.facts.version, &row.facts.recoverUntil, &row.facts.coverageGap,
				&row.facts.legacyCoverage, &row.projectDeleted, &row.facts.forcedDeletion)
		if errors.Is(err, pgx.ErrNoRows) && id == project {
			row, err = a.lockLegacyProject(ctx, project)
		}
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, errBinNotRetained
		}
		if err != nil {
			return nil, err
		}
		result = append(result, row)
	}
	return result, nil
}
