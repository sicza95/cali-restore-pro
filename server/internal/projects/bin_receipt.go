package projects

import (
	"context"
	"errors"
)

// Once the deletion worker drops a project, only the issuer of a whole-project
// purge can recover that receipt. Existing projects always use current roles.
func (a fileAccess) allowBinReceipt(ctx context.Context, project, operation string) error {
	_, err := a.binManager(ctx, project)
	if !errors.Is(err, errFileMissing) {
		return err
	}
	var issued bool
	err = a.tx.QueryRow(ctx, `SELECT EXISTS (
 SELECT 1 FROM bin_receipts r JOIN project_deletions d ON d.id=r.project_id
 WHERE r.project_id=$1 AND r.operation_id=$2 AND r.purge_issuer=$3 AND d.purged_at IS NOT NULL
)`, project, operation, a.account).Scan(&issued)
	if err != nil {
		return err
	}
	if !issued {
		return errFileMissing
	}
	return nil
}
