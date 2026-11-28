package projects

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"

	"github.com/sicza95/cali-restore-pro/server/internal/httpjson"
	"github.com/sicza95/cali-restore-pro/server/internal/identity"
)

func validProjectDeletionAction(action string) bool {
	return action == "delete" || action == "purge" || action == "recover"
}

func projectDeletionDigest(action string) string {
	sum := sha256.Sum256([]byte("legacy-project-deletion:" + action))
	return hex.EncodeToString(sum[:])
}

func (s *Service) changeProjectDeletion(ctx context.Context, raw, project, action, operation string) (result deletionStatus, err error) {
	if !httpjson.UUID(project) || !validProjectDeletionAction(action) || operation != "" && !httpjson.UUID(operation) {
		return result, identity.ErrInvalid
	}
	err = s.withFileLock(ctx, raw, lifecycleWriteLock, func(a fileAccess) error {
		if operation == "" {
			result, err = a.projectDeletion(ctx, project, action)
			return err
		}
		digest := projectDeletionDigest(action)
		saved, err := a.projectDeletionReceipt(ctx, project, operation, digest)
		if err != nil {
			return err
		}
		if saved != nil {
			result = *saved
			return nil
		}
		result, err = a.projectDeletion(ctx, project, action)
		if err != nil {
			return err
		}
		encoded, err := json.Marshal(result)
		if err != nil {
			return err
		}
		_, err = a.tx.Exec(ctx, `INSERT INTO bin_receipts(operation_id,project_id,digest,outcome,purge_issuer)
VALUES($1,$2,$3,$4,CASE WHEN $5='purge' THEN $6::uuid END)`, operation, project, digest, encoded, action, a.account)
		return err
	})
	return
}

func (s *Service) lookupProjectDeletion(ctx context.Context, raw, project, action, operation string) (result *deletionStatus, err error) {
	if !httpjson.UUID(project) || !httpjson.UUID(operation) || !validProjectDeletionAction(action) {
		return nil, identity.ErrInvalid
	}
	err = s.withFiles(ctx, raw, func(a fileAccess) error {
		result, err = a.projectDeletionReceipt(ctx, project, operation, projectDeletionDigest(action))
		return err
	})
	return
}

func (a fileAccess) projectDeletionReceipt(ctx context.Context, project, operation, digest string) (*deletionStatus, error) {
	var allowed bool
	var storedProject, storedDigest *string
	var saved []byte
	err := a.tx.QueryRow(ctx, `SELECT EXISTS (
 SELECT 1 FROM project_owners WHERE project_id=$1 AND account_id=$3
) OR coalesce(r.project_id=$1 AND r.purge_issuer=$3,false),r.project_id::text,r.digest,r.outcome
FROM (VALUES ($2::uuid)) AS op(id) LEFT JOIN bin_receipts r ON r.operation_id=op.id`, project, operation, a.account).
		Scan(&allowed, &storedProject, &storedDigest, &saved)
	if err != nil {
		return nil, err
	}
	if !allowed {
		return nil, errFileMissing
	}
	if storedProject == nil {
		return nil, nil
	}
	if *storedProject != project || *storedDigest != digest {
		return nil, errBinDigestMismatch
	}
	var outcome deletionStatus
	return &outcome, json.Unmarshal(saved, &outcome)
}
