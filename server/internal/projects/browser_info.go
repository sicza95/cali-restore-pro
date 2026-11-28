package projects

import (
	"context"
	"encoding/json"
	"net/http"

	"github.com/sicza95/cali-restore-pro/server/internal/httpjson"
	"github.com/sicza95/cali-restore-pro/server/internal/identity"
)

// Hosting removal is separate from trash: the host explicitly removes remote
// access while retaining their complete local project. Quota locks serialize it
// with transfers, revision writes, invitations and file uploads.
func (h *HTTP) browserInfoRoutes(route func(string, bool, http.HandlerFunc)) {
	const path = "/api/v1/hosted-projects/{project}"
	route("GET "+path+"/storage", true, func(w http.ResponseWriter, r *http.Request) {
		project := r.PathValue("project")
		if !httpjson.UUID(project) {
			identity.Failure(w, identity.ErrInvalid)
			return
		}
		var bytes int64
		err := h.service.withFiles(r.Context(), h.raw(r), func(a fileAccess) error {
			if err := a.requireProjectOwner(r.Context(), project); err != nil {
				return err
			}
			return a.tx.QueryRow(r.Context(), `SELECT
    (SELECT coalesce(sum(charged_bytes),0)::bigint FROM encrypted_files WHERE project_id=$1) +
    (SELECT coalesce(sum(octet_length(salt)+octet_length(ciphertext)),0)::bigint FROM project_revision_heads WHERE project_id=$1)`, project).Scan(&bytes)
		})
		if err != nil {
			fileFailure(w, err)
			return
		}
		httpjson.Respond(w, 200, map[string]int64{"bytes": bytes})
	})
	route("DELETE "+path+"/hosting", true, func(w http.ResponseWriter, r *http.Request) {
		project := r.PathValue("project")
		var body struct {
			Confirm      bool            `json:"confirm"`
			BinTransfer  json.RawMessage `json:"binTransfer"`
			ExpectedHead *struct {
				Epoch    string `json:"epoch"`
				Revision int    `json:"revision"`
			} `json:"expectedHead"`
		}
		if !httpjson.UUID(project) {
			identity.Failure(w, identity.ErrInvalid)
			return
		}
		if !httpjson.DecodeBounded(w, r, &body, 1200*1024) {
			return
		}
		if !body.Confirm || body.ExpectedHead != nil &&
			(!httpjson.UUID(body.ExpectedHead.Epoch) || body.ExpectedHead.Revision < 1) {
			identity.Failure(w, identity.ErrInvalid)
			return
		}
		var transfer map[string]int64
		if body.BinTransfer != nil && (json.Unmarshal(body.BinTransfer, &transfer) != nil || transfer == nil) {
			identity.Failure(w, identity.ErrInvalid)
			return
		}
		err := h.service.withFileLock(r.Context(), h.raw(r), lifecycleWriteLock, func(a fileAccess) error {
			if err := a.hosts(r.Context(), project); err != nil {
				return err
			}
			if err := a.checkHostingBinTransfer(r.Context(), project, transfer); err != nil {
				return err
			}
			state, err := a.revisionHead(r.Context(), project, nil, false)
			if err != nil {
				return err
			}
			if (state.Head == nil) != (body.ExpectedHead == nil) ||
				state.Head != nil && (body.ExpectedHead.Epoch != state.Epoch || body.ExpectedHead.Revision != state.Head.Revision) {
				return errBinStale
			}
			if _, err := a.tx.Exec(r.Context(), `INSERT INTO hosting_removed_projects(id,host_id) VALUES($1,$2)`, project, a.account); err != nil {
				return err
			}
			if _, err := a.tx.Exec(r.Context(), `INSERT INTO hosting_removed_files(id)
    SELECT id FROM encrypted_files WHERE project_id=$1 ON CONFLICT DO NOTHING`, project); err != nil {
				return err
			}
			_, err = a.tx.Exec(r.Context(), `DELETE FROM hosted_projects WHERE id=$1`, project)
			return err
		})
		if err != nil {
			if binFailureCode(err) != "" {
				binFailure(w, err)
			} else {
				fileFailure(w, err)
			}
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
}

// checkHostingBinTransfer runs under the lifecycle lock, which also guards Bin commands
// and expiry. A set mismatch takes precedence over any individual version mismatch.
func (a fileAccess) checkHostingBinTransfer(ctx context.Context, project string, transfer map[string]int64) error {
	rows, err := a.tx.Query(ctx, `SELECT deletion_id::text,version FROM bin_entries WHERE project_id=$1 AND state='retained'`, project)
	if err != nil {
		return err
	}
	defer rows.Close()
	count, missing, stale := 0, false, false
	for rows.Next() {
		var id string
		var version int64
		if err := rows.Scan(&id, &version); err != nil {
			return err
		}
		expected, present := transfer[id]
		count++
		missing = missing || !present
		stale = stale || expected != version
	}
	if err := rows.Err(); err != nil {
		return err
	}
	if missing || count != len(transfer) {
		return errBinIncomplete
	}
	if stale {
		return errBinStale
	}
	return nil
}
