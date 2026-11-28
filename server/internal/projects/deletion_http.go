package projects

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"

	"github.com/jackc/pgx/v5"
	"github.com/sicza95/cali-restore-pro/server/internal/httpjson"
	"github.com/sicza95/cali-restore-pro/server/internal/identity"
)

func (s *Service) recoverAccount(ctx context.Context, email, password string) error {
	account, verifier, err := s.accounts.CheckPasswordState(ctx, email, password, "pending_deletion")
	if err != nil {
		return err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(context.Background())
	if _, err := tx.Exec(ctx, lifecycleWriteLock); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock($1)", identity.MutationLock); err != nil {
		return err
	}
	var hash string
	err = tx.QueryRow(ctx, `SELECT password_hash FROM accounts WHERE id=$1 AND state='pending_deletion' FOR UPDATE`, account.ID).Scan(&hash)
	if errors.Is(err, pgx.ErrNoRows) || err == nil && hash != verifier {
		return identity.ErrCredentials
	}
	if err != nil {
		return err
	}
	var state string
	err = tx.QueryRow(ctx, `DELETE FROM account_deletions WHERE id=$1 AND recover_until>clock_timestamp()
 AND purged_at IS NULL RETURNING previous_state`, account.ID).Scan(&state)
	if errors.Is(err, pgx.ErrNoRows) {
		return identity.ErrCredentials
	}
	if err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM project_deletions WHERE forced_account_id=$1 AND purged_at IS NULL`, account.ID); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `UPDATE accounts SET state=$2 WHERE id=$1`, account.ID, state); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (h *HTTP) deletionRoutes(route func(string, bool, http.HandlerFunc)) {
	route("POST /api/v1/auth/recover-deleted-account", false, func(w http.ResponseWriter, r *http.Request) {
		var body struct{ Email, Password string }
		if !httpjson.Decode(w, r, &body) {
			return
		}
		if err := h.service.recoverAccount(r.Context(), body.Email, body.Password); err != nil {
			identity.Failure(w, err)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
	for _, path := range []string{"POST /api/v1/account/deletion", "POST /api/v1/admin/accounts/{id}/deletion"} {
		route(path, true, h.changeAccountDeletion)
	}
	route("GET /api/v1/hosted-project-trash", true, func(w http.ResponseWriter, r *http.Request) {
		list := []deletionStatus{}
		err := h.service.withFiles(r.Context(), h.raw(r), func(a fileAccess) error {
			rows, err := a.tx.Query(r.Context(), `SELECT d.id,d.recover_until,d.deleted_at+interval '2160 hours'
 FROM project_deletions d JOIN project_owners o ON o.project_id=d.id
 WHERE o.account_id=$1 ORDER BY d.recover_until,d.id`, a.account)
			if err != nil {
				return err
			}
			list, err = pgx.CollectRows(rows, pgx.RowToStructByPos[deletionStatus])
			return err
		})
		if err != nil {
			identity.Failure(w, err)
			return
		}
		if list == nil {
			list = []deletionStatus{}
		}
		httpjson.Respond(w, 200, list)
	})
	route("POST /api/v1/hosted-projects/{project}/deletion", true, h.changeProjectDeletion)
	route("GET /api/v1/hosted-projects/{project}/deletion/operations/{operation}", true, h.lookupProjectDeletion)
}

func (h *HTTP) changeAccountDeletion(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Confirm             bool `json:"confirm"`
		PendingWorkResolved bool `json:"pendingWorkResolved"`
		Purge               bool `json:"purge"`
		Force               bool `json:"force"`
	}
	if !httpjson.Decode(w, r, &body) {
		return
	}
	id := r.PathValue("id")
	if !body.Confirm || !body.Force && !body.PendingWorkResolved || body.Force && id == "" || id != "" && !httpjson.UUID(id) {
		identity.Failure(w, identity.ErrInvalid)
		return
	}
	var result deletionStatus
	err := h.service.withFileLock(r.Context(), h.raw(r), lifecycleWriteLock, func(a fileAccess) error {
		ctx := r.Context()
		actor, err := identity.LookupSession(ctx, a.tx, h.raw(r))
		if err != nil {
			return err
		}
		if err := identity.RequireRecent(actor); err != nil {
			return err
		}
		if id == "" {
			id = a.account
		} else if !actor.Account.Allows(identity.ManageRoles) || id != a.account && actor.Account.Role != "superuser" {
			return identity.ErrForbidden
		}
		if body.Force && (id == a.account || actor.Account.Role != "superuser") {
			return identity.ErrForbidden
		}
		result, err = a.deleteAccount(ctx, id, body.Purge, body.Force)
		return err
	})
	if err != nil {
		identity.Failure(w, err)
		return
	}
	if r.PathValue("id") == "" {
		h.setCookie(w, "")
	}
	httpjson.Respond(w, 200, result)
}

func (h *HTTP) changeProjectDeletion(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Action      string          `json:"action"`
		Confirm     bool            `json:"confirm"`
		OperationID json.RawMessage `json:"operationId"`
	}
	if !httpjson.Decode(w, r, &body) {
		return
	}
	var operation string
	if !body.Confirm || body.OperationID != nil && (json.Unmarshal(body.OperationID, &operation) != nil || !httpjson.UUID(operation)) {
		identity.Failure(w, identity.ErrInvalid)
		return
	}
	result, err := h.service.changeProjectDeletion(r.Context(), h.raw(r), r.PathValue("project"), body.Action, operation)
	if err != nil {
		binFailure(w, err)
		return
	}
	if body.Action == "recover" {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	httpjson.Respond(w, 200, result)
}

func (h *HTTP) lookupProjectDeletion(w http.ResponseWriter, r *http.Request) {
	result, err := h.service.lookupProjectDeletion(r.Context(), h.raw(r), r.PathValue("project"), r.URL.Query().Get("action"), r.PathValue("operation"))
	if err != nil {
		binFailure(w, err)
		return
	}
	if result == nil {
		w.Header().Set("Cache-Control", "no-store")
		w.WriteHeader(http.StatusNoContent)
		return
	}
	httpjson.Respond(w, http.StatusOK, result)
}
