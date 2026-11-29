package projects

import (
	"context"
	"time"
)

// binSplit keeps one unselected child of an ancestor being restored as a container.
type binSplit struct {
	binTrash
	AncestorDeletionID string `json:"ancestorDeletionId"`
}

func (a fileAccess) createBinSplits(ctx context.Context, project string, cmd binCommand, rows []binRow, outcome *binOutcome) error {
	parents := make(map[string]binRow, len(rows))
	for _, row := range rows {
		parents[row.id] = row
	}
	entities := make(map[string]bool, len(cmd.Splits))
	for _, split := range cmd.Splits {
		t := &split.binTrash
		parent, present := parents[split.AncestorDeletionID]
		if !present || !validBinSplit(project, parent, split) || entities[t.EntityID] {
			return errBinIncomplete
		}
		entities[t.EntityID] = true
		var unavailable bool
		var deletedAt time.Time
		var deletedBy *string
		err := a.tx.QueryRow(ctx, `SELECT deleted_at,deleted_by::text,
 EXISTS(SELECT 1 FROM bin_entries WHERE deletion_id=$2)
 OR EXISTS(SELECT 1 FROM bin_fences WHERE deletion_id=$2)
 FROM bin_entries WHERE deletion_id=$1`, parent.id, t.DeletionID).Scan(&deletedAt, &deletedBy, &unavailable)
		if err != nil {
			return err
		}
		if unavailable {
			return errBinNotRetained
		}
		if err := a.commitBinChunks(ctx, project, t); err != nil {
			return err
		}
		deadline := parent.facts.recoverUntil
		if err := a.insertBinEntry(ctx, project, cmd.OperationID, t, deletedAt, deletedBy, deadline, &outcome.Head.Revision); err != nil {
			return err
		}
		// Transfer only assets pinned by the ancestor. A different entry restored in this
		// command can make a shared photo live again, so clear exclusivity for that photo.
		tag, err := a.tx.Exec(ctx, `INSERT INTO bin_pins(asset_id,deletion_id,exclusive)
 SELECT p.asset_id,$2,p.exclusive AND NOT EXISTS(
  SELECT 1 FROM bin_pins live WHERE live.asset_id=p.asset_id AND live.deletion_id<>$1 AND live.deletion_id=ANY($4::uuid[])
 ) FROM bin_pins p WHERE p.deletion_id=$1 AND p.asset_id=ANY($3::uuid[])`, parent.id, t.DeletionID, t.Assets, cmd.DeletionIDs)
		if err != nil {
			return err
		}
		if tag.RowsAffected() != int64(len(t.Assets)) {
			return errBinIncomplete
		}
		outcome.Versions[t.DeletionID] = 1
		outcome.RecoverUntil[t.DeletionID] = deadline
	}
	return nil
}

func validBinSplit(project string, parent binRow, split binSplit) bool {
	if parent.legacy || parent.facts.legacyCoverage || parent.facts.coverageGap ||
		!validBinTrash(&split.binTrash) || len(split.CoverageMissing) != 0 || len(split.ExclusiveAssets) != 0 ||
		split.DeletionID == project || split.EntityID == project {
		return false
	}
	switch split.EntityKind {
	case "object":
		return parent.kind == "project"
	case "surface":
		return *split.ObjectID != project && *split.ObjectID != split.EntityID &&
			(parent.kind == "project" || (parent.kind == "object" && *split.ObjectID == parent.entity))
	default:
		return false
	}
}
