package projects

import (
	"context"
	"slices"
	"strings"

	"github.com/sicza95/cali-restore-pro/server/internal/httpjson"
	"github.com/sicza95/cali-restore-pro/server/internal/identity"
)

// A nil declaration is unknown; an explicit empty slice declares no live assets.
// Normalize the set so an identical retry may send IDs in a different order.
func revisionAssets(ids []string) ([]string, error) {
	if ids == nil {
		return nil, nil
	}
	if len(ids) > 10000 {
		return nil, identity.ErrInvalid
	}
	refs := make([]string, len(ids))
	for i, id := range ids {
		if !httpjson.UUID(id) {
			return nil, identity.ErrInvalid
		}
		refs[i] = strings.ToLower(id)
	}
	slices.Sort(refs)
	for i := 1; i < len(refs); i++ {
		if refs[i] == refs[i-1] {
			return nil, identity.ErrInvalid
		}
	}
	return refs, nil
}

func (a fileAccess) validateRevisionAssets(ctx context.Context, project string, refs []string) error {
	var missing bool
	err := a.tx.QueryRow(ctx, `SELECT EXISTS (
 SELECT 1 FROM unnest($2::uuid[]) asset(id) WHERE NOT EXISTS (
  SELECT 1 FROM encrypted_files f WHERE f.id=asset.id AND f.project_id=$1
  AND (f.state='committed' OR (f.state='staged' AND f.expires_at>clock_timestamp()))
 ))`, project, refs).Scan(&missing)
	if err != nil {
		return err
	}
	if missing {
		return identity.ErrInvalid
	}
	return nil
}
