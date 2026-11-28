package projects

import (
	"context"
	"net/http"
	"slices"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/sicza95/cali-restore-pro/server/internal/httpjson"
	"github.com/sicza95/cali-restore-pro/server/internal/identity"
)

// maxPurgedQuery bounds one purged-projects lookup; clients send their device copies in pages.
const maxPurgedQuery = 100

// purgedProjects reports which of the given hosted project IDs were permanently deleted. A purge
// removes the ownership rows, so the answer comes from what outlives it: the deletion record and
// the project's own terminal fence. Callers name IDs they already hold; nothing else is listed.
func (a fileAccess) purgedProjects(ctx context.Context, ids []string) ([]string, error) {
	rows, err := a.tx.Query(ctx, `SELECT id::text FROM project_deletions WHERE id=ANY($1::uuid[]) AND purged_at IS NOT NULL
 UNION SELECT project_id::text FROM bin_fences WHERE project_id=ANY($1::uuid[]) AND entity_id=project_id AND state='purged'
 ORDER BY 1`, ids)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}

func parsePurgedQuery(raw string) ([]string, bool) {
	if raw == "" {
		return nil, false
	}
	ids := strings.Split(raw, ",")
	if len(ids) > maxPurgedQuery {
		return nil, false
	}
	for i, id := range ids {
		ids[i] = strings.ToLower(id)
		if !httpjson.UUID(ids[i]) {
			return nil, false
		}
	}
	slices.Sort(ids)
	return slices.Compact(ids), true
}

func (h *HTTP) purgedProjectRoutes(route func(string, bool, http.HandlerFunc)) {
	route("GET /api/v1/purged-projects", true, func(w http.ResponseWriter, r *http.Request) {
		ids, ok := parsePurgedQuery(r.URL.Query().Get("ids"))
		if !ok {
			identity.Failure(w, identity.ErrInvalid)
			return
		}
		purged := []string{}
		err := h.service.withFiles(r.Context(), h.raw(r), func(a fileAccess) error {
			found, err := a.purgedProjects(r.Context(), ids)
			if found != nil {
				purged = found
			}
			return err
		})
		if err != nil {
			identity.Failure(w, err)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		httpjson.Respond(w, 200, map[string][]string{"purged": purged})
	})
}
