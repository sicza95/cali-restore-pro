package projects

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
)

// binTrash describes the entry a trash command creates. Sealed fields stay opaque to the server.
type binTrash struct {
	DeletionID      string             `json:"deletionId"`
	EntityKind      string             `json:"entityKind"`
	EntityID        string             `json:"entityId"`
	ObjectID        *string            `json:"objectId"`
	ManifestSchema  int                `json:"manifestSchema"`
	ManifestSHA256  string             `json:"manifestSha256"`
	CoverageMissing []string           `json:"coverageMissing"`
	SourceRevision  int                `json:"sourceRevision"`
	LogicalBytes    int64              `json:"logicalBytes"`
	ChunkCount      int                `json:"chunkCount"`
	Assets          []string           `json:"assets"`
	ExclusiveAssets []string           `json:"exclusiveAssets,omitempty"`
	Display         revisionCiphertext `json:"display"`
	Manifest        revisionCiphertext `json:"manifest"`
}

type binCommand struct {
	OperationID      string           `json:"operationId"`
	Digest           string           `json:"digest"`
	WriterProtocol   int              `json:"writerProtocol"`
	Intent           string           `json:"intent"`
	DeletionIDs      []string         `json:"deletionIds"`
	ExpectedCascade  map[string]int64 `json:"expectedCascade"`
	ExpectedVersions map[string]int64 `json:"expectedVersions"`
	// Head is the child graph change committed with the lifecycle transition.
	Head   *revisionWrite `json:"head"`
	Trash  *binTrash      `json:"trash"`
	Splits []binSplit     `json:"splits,omitempty"`
}

type binOutcome struct {
	Versions map[string]int64 `json:"versions"`
	// Cascaded lists retained entries purged with their project.
	Cascaded     []string             `json:"cascaded"`
	RecoverUntil map[string]time.Time `json:"recoverUntil"`
	Head         *revisionHead        `json:"head"`
}

// binExecute runs one lifecycle command in the caller's transaction, which holds the lifecycle
// write lock. Head, entries, chunks, pins, fences and the receipt commit together.
func (a fileAccess) binExecute(ctx context.Context, project string, cmd binCommand) (binOutcome, error) {
	outcome := binOutcome{Versions: map[string]int64{}, Cascaded: []string{}, RecoverUntil: map[string]time.Time{}}
	if err := checkWriterProtocol(cmd.WriterProtocol); err != nil {
		return outcome, err
	}
	actor, err := a.binManager(ctx, project)
	if err != nil {
		return outcome, err
	}
	if saved, err := a.binReceipt(ctx, project, cmd.OperationID, cmd.Digest); err != nil {
		return outcome, err
	} else if saved != nil {
		return *saved, nil
	}
	if len(cmd.Splits) != 0 {
		if cmd.Intent != "restore" || cmd.Head == nil {
			return outcome, errBinIncomplete
		}
		if !a.bin.Writes {
			return outcome, errBinWritesDisabled
		}
	}
	now, err := a.now(ctx)
	if err != nil {
		return outcome, err
	}
	switch cmd.Intent {
	case "trash":
		if !a.bin.Writes {
			return outcome, errBinWritesDisabled
		}
		if err = a.binGrowth(ctx, project, 0); err == nil {
			err = a.binTrash(ctx, project, cmd, &outcome, now)
		}
	case "restore", "purge":
		err = a.binFinish(ctx, project, cmd, actor, &outcome, now)
	default:
		err = errBinForbidden
	}
	if err != nil {
		return outcome, err
	}
	encoded, err := json.Marshal(outcome)
	if err != nil {
		return outcome, err
	}
	_, err = a.tx.Exec(ctx, `INSERT INTO bin_receipts(operation_id,project_id,digest,outcome,purge_issuer)
VALUES($1,$2,$3,$4,CASE WHEN $5='purge' AND EXISTS(SELECT 1 FROM bin_fences WHERE project_id=$2 AND entity_id=$2 AND digest=$3 AND state='purged')
 THEN $6::uuid ELSE NULL END)`, cmd.OperationID, project, cmd.Digest, encoded, cmd.Intent, a.account)
	return outcome, err
}

func (a fileAccess) binReceipt(ctx context.Context, project, operation, digest string) (*binOutcome, error) {
	var stored string
	var saved []byte
	err := a.tx.QueryRow(ctx, `SELECT digest,outcome FROM bin_receipts WHERE operation_id=$1 AND project_id=$2`, operation, project).Scan(&stored, &saved)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if _, err := binReplay(stored, digest); err != nil {
		return nil, err
	}
	var outcome binOutcome
	return &outcome, json.Unmarshal(saved, &outcome)
}

func (a fileAccess) now(ctx context.Context) (now time.Time, err error) {
	err = a.tx.QueryRow(ctx, `SELECT clock_timestamp()`).Scan(&now)
	return
}

func (a fileAccess) binTrash(ctx context.Context, project string, cmd binCommand, outcome *binOutcome, now time.Time) error {
	t := cmd.Trash
	if t == nil || t.ChunkCount < 1 || (t.EntityKind == "project") == (cmd.Head != nil) || !validExclusiveAssets(t) {
		return errBinIncomplete
	}
	// New hosted deletions must be completely recoverable; nothing incomplete is accepted.
	if len(t.CoverageMissing) > 0 {
		return errBinIncomplete
	}
	var purged bool
	if err := a.tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM bin_fences
 WHERE project_id=$1 AND state='purged' AND entity_id IN ($2::uuid,$3::uuid))`, project, t.EntityID, t.ObjectID).Scan(&purged); err != nil {
		return err
	}
	if purged {
		return errBinNotRetained
	}
	var missingAsset bool
	if err := a.tx.QueryRow(ctx, `SELECT EXISTS (
 SELECT 1 FROM unnest($2::uuid[]) AS asset(id) WHERE NOT EXISTS (
  SELECT 1 FROM encrypted_files f WHERE f.id=asset.id AND f.project_id=$1 AND f.state='committed'
 ))`, project, t.Assets).Scan(&missingAsset); err != nil {
		return err
	}
	if missingAsset {
		return errBinIncomplete
	}
	if err := a.commitBinChunks(ctx, project, t); err != nil {
		return err
	}
	recoverUntil := now.Add(binRecovery)
	var committed *int
	if t.EntityKind == "project" {
		// The existing whole-project gate; forced account deletion keeps its shorter deadline.
		err := a.tx.QueryRow(ctx, `INSERT INTO project_deletions(id,deleted_at,recover_until) VALUES($1,$2,$3)
 ON CONFLICT(id) DO NOTHING RETURNING recover_until`, project, now, recoverUntil).Scan(&recoverUntil)
		if errors.Is(err, pgx.ErrNoRows) {
			return errBinNotRetained
		}
		if err != nil {
			return err
		}
	} else {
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
		committed = &state.Head.Revision
	}
	if err := a.insertBinEntry(ctx, project, cmd.OperationID, t, now, &a.account, recoverUntil, committed); err != nil {
		return err
	}
	if _, err := a.tx.Exec(ctx, `INSERT INTO bin_pins(asset_id,deletion_id,exclusive)
 SELECT asset.id,$2,asset.id=ANY(coalesce($3::uuid[],'{}')) FROM unnest($1::uuid[]) AS asset(id)
 ON CONFLICT DO NOTHING`, t.Assets, t.DeletionID, t.ExclusiveAssets); err != nil {
		return err
	}
	// A new pin supersedes an older collection job, even if this entry is
	// purged again before the worker checks for pins.
	if _, err := a.tx.Exec(ctx, `DELETE FROM bin_collections WHERE asset_id=ANY($1::uuid[])`, t.Assets); err != nil {
		return err
	}
	outcome.Versions[t.DeletionID] = 1
	outcome.RecoverUntil[t.DeletionID] = recoverUntil
	return nil
}

func (a fileAccess) insertBinEntry(ctx context.Context, project, operation string, t *binTrash, deletedAt time.Time, deletedBy *string, deadline time.Time, revision *int) error {
	_, err := a.tx.Exec(ctx, `INSERT INTO bin_entries(deletion_id,project_id,entity_kind,entity_id,object_id,deleted_at,deleted_by,recover_until,
 manifest_schema,manifest_sha256,coverage_missing,source_revision,operation_id,logical_bytes,chunk_count,display_salt,display_ciphertext,manifest_salt,manifest_ciphertext,committed_revision)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)`,
		t.DeletionID, project, t.EntityKind, t.EntityID, t.ObjectID, deletedAt, deletedBy, deadline, t.ManifestSchema, t.ManifestSHA256,
		[]string{}, t.SourceRevision, operation, t.LogicalBytes, t.ChunkCount, t.Display.Salt, t.Display.Ciphertext, t.Manifest.Salt, t.Manifest.Ciphertext, revision)
	return err
}

func (a fileAccess) commitBinChunks(ctx context.Context, project string, t *binTrash) error {
	tag, err := a.tx.Exec(ctx, `UPDATE bin_chunks SET committed=true WHERE deletion_id=$1 AND project_id=$2 AND NOT committed AND idx<$3`,
		t.DeletionID, project, t.ChunkCount)
	if err != nil {
		return err
	}
	if tag.RowsAffected() != int64(t.ChunkCount) {
		return errBinIncomplete
	}
	_, err = a.tx.Exec(ctx, `DELETE FROM bin_chunks WHERE deletion_id=$1 AND project_id=$2 AND NOT committed`, t.DeletionID, project)
	return err
}

func validExclusiveAssets(t *binTrash) bool {
	if len(t.ExclusiveAssets) == 0 {
		return true
	}
	if (t.EntityKind != "object" && t.EntityKind != "surface") || len(t.ExclusiveAssets) > len(t.Assets) {
		return false
	}
	assets := make(map[string]bool, len(t.Assets))
	for _, id := range t.Assets {
		assets[id] = true
	}
	for _, id := range t.ExclusiveAssets {
		if !assets[id] {
			return false
		}
	}
	return true
}

// requireLiveProject rejects child graph changes while the whole project is in the Bin.
func (a fileAccess) requireLiveProject(ctx context.Context, project string) error {
	var deleted bool
	if err := a.tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM project_deletions WHERE id=$1)`, project).Scan(&deleted); err != nil {
		return err
	}
	if deleted {
		return errBinNotRetained
	}
	return nil
}
