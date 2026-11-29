package projects

import (
	"bytes"
	"context"
	"errors"
	"net/http"
	"slices"

	"github.com/jackc/pgx/v5"
	"github.com/sicza95/cali-restore-pro/server/internal/httpjson"
	"github.com/sicza95/cali-restore-pro/server/internal/identity"
)

var (
	errRevisionConflict = errors.New("project revision conflict")
	errRevisionEpoch    = errors.New("project revision epoch changed")
	errRevisionBinFloor = errors.New("project revision predates a Bin change")
)

type revisionCiphertext struct {
	Salt       []byte `json:"salt"`
	Ciphertext []byte `json:"ciphertext"`
}

type revisionHead struct {
	revisionCiphertext
	Revision int    `json:"revision"`
	Epoch    string `json:"epoch"`
}

type revisionState struct {
	Epoch            string        `json:"epoch"`
	Head             *revisionHead `json:"head"`
	BinRevisionFloor int           `json:"binRevisionFloor"`
}

type revisionWrite struct {
	revisionCiphertext
	Expected *int   `json:"expected"`
	Epoch    string `json:"epoch"`
	// SourceRevision is the head the submitted graph was based on before any conflict review.
	SourceRevision *int `json:"sourceRevision,omitempty"`
	// Nil (including JSON null) is a legacy head with unknown asset references.
	ReferencedAssets []string `json:"referencedAssets"`
}

func (a fileAccess) projectRevision(ctx context.Context, project string, next *revisionWrite) (revisionState, error) {
	if err := a.requireProjectOwner(ctx, project); err != nil {
		return revisionState{}, err
	}
	return a.revisionHead(ctx, project, next, false)
}

// revisionHead reads, and with next compare-and-sets, the project head. Callers authorize first:
// ordinary sync requires an owner, Bin commands use the purpose-scoped Bin authorizer.
func (a fileAccess) revisionHead(ctx context.Context, project string, next *revisionWrite, binChange bool) (revisionState, error) {
	var state revisionState
	var host *string
	if err := a.tx.QueryRow(ctx, `SELECT sync_epoch::text,host_id::text,bin_revision_floor FROM hosted_projects WHERE id=$1`, project).
		Scan(&state.Epoch, &host, &state.BinRevisionFloor); err != nil {
		return state, err
	}
	var head revisionHead
	var storedAssets []string
	err := a.tx.QueryRow(ctx, `SELECT revision,epoch::text,salt,ciphertext,referenced_assets FROM project_revision_heads WHERE project_id=$1`, project).
		Scan(&head.Revision, &head.Epoch, &head.Salt, &head.Ciphertext, &storedAssets)
	if err == nil {
		state.Head = &head
	} else if !errors.Is(err, pgx.ErrNoRows) {
		return state, err
	}
	if next == nil {
		return state, nil
	}
	refs, err := revisionAssets(next.ReferencedAssets)
	if err != nil {
		return state, err
	}
	if host == nil {
		return state, identity.ErrForbidden
	}
	if next.Epoch != state.Epoch {
		return state, errRevisionEpoch
	}
	if !binChange && state.BinRevisionFloor > 0 {
		if next.SourceRevision == nil {
			return state, errBinProtocolOutdated
		}
		if *next.SourceRevision < state.BinRevisionFloor {
			return state, errRevisionBinFloor
		}
	}
	if err := a.checkOriginalPublication(ctx, project, ""); err != nil {
		return state, err
	}

	// Lock quota and feature state alongside file uploads. Co-owners can contend
	// with the host (who takes the account lock first), so never wait here.
	var enabled bool
	var quota int64
	if err := a.tx.QueryRow(ctx, `SELECT state='active' AND server_features,quota_mib::bigint*1048576
 FROM accounts WHERE id=$1 FOR NO KEY UPDATE NOWAIT`, host).Scan(&enabled, &quota); err != nil {
		return state, err
	}
	if !enabled {
		return state, identity.ErrForbidden
	}
	expected := *next.Expected
	if head.Revision != expected {
		// A lost response can replay the identical sealed request. Only the
		// current head can acknowledge a replay, and only in its current epoch.
		if !binChange && head.Revision == expected+1 && head.Epoch == next.Epoch &&
			bytes.Equal(head.Salt, next.Salt) && bytes.Equal(head.Ciphertext, next.Ciphertext) &&
			(storedAssets == nil) == (refs == nil) && slices.Equal(storedAssets, refs) {
			return state, nil
		}
		return state, errRevisionConflict
	}
	if err := a.validateRevisionAssets(ctx, project, refs); err != nil {
		return state, err
	}
	hostAccess := a
	hostAccess.account = *host
	used, err := hostAccess.usage(ctx)
	if err != nil {
		return state, err
	}
	if used-int64(len(head.Salt)+len(head.Ciphertext))+int64(len(next.Salt)+len(next.Ciphertext)) > quota {
		return state, errFileQuota
	}
	_, err = a.tx.Exec(ctx, `INSERT INTO project_revision_heads (project_id,revision,epoch,salt,ciphertext,referenced_assets)
 VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (project_id) DO UPDATE
 SET revision=excluded.revision,epoch=excluded.epoch,salt=excluded.salt,ciphertext=excluded.ciphertext,
 referenced_assets=excluded.referenced_assets`,
		project, expected+1, next.Epoch, next.Salt, next.Ciphertext, refs)
	state.Head = &revisionHead{revisionCiphertext: next.revisionCiphertext, Revision: expected + 1, Epoch: next.Epoch}
	if err == nil && binChange {
		state.BinRevisionFloor = state.Head.Revision
		_, err = a.tx.Exec(ctx, `UPDATE hosted_projects SET bin_revision_floor=$2 WHERE id=$1`, project, state.BinRevisionFloor)
	}
	return state, err
}

func (h *HTTP) revisionRoutes(route func(string, bool, http.HandlerFunc)) {
	const path = "/api/v1/hosted-projects/{project}/revision"
	handle := func(w http.ResponseWriter, r *http.Request) {
		project, account := r.PathValue("project"), r.Header.Get("X-Sync-Account")
		if !httpjson.UUID(project) || !httpjson.UUID(account) {
			identity.Failure(w, identity.ErrInvalid)
			return
		}
		var next *revisionWrite
		if r.Method == http.MethodPut {
			next = new(revisionWrite)
			if !httpjson.DecodeBounded(w, r, next, 512*1024) {
				return
			}
			if next.Expected == nil || *next.Expected < 0 || *next.Expected >= 2147483647 ||
				next.SourceRevision != nil && (*next.SourceRevision < 0 || *next.SourceRevision > *next.Expected) ||
				!httpjson.UUID(next.Epoch) || len(next.Salt) != 32 || len(next.Ciphertext) < 16 || len(next.Ciphertext) > 65552 {
				identity.Failure(w, identity.ErrInvalid)
				return
			}
		}
		var state revisionState
		err := h.service.withFiles(r.Context(), h.raw(r), func(a fileAccess) error {
			if a.account != account {
				return identity.ErrForbidden
			}
			var err error
			state, err = a.projectRevision(r.Context(), project, next)
			return err
		})
		switch {
		case errors.Is(err, errRevisionConflict):
			httpjson.Respond(w, 409, map[string]string{"error": "revision_conflict"})
		case errors.Is(err, errRevisionEpoch):
			httpjson.Respond(w, 409, map[string]string{"error": "revision_epoch_changed"})
		case errors.Is(err, errRevisionBinFloor):
			httpjson.Respond(w, 409, map[string]string{"error": "revision_bin_changed"})
		case errors.Is(err, errBinProtocolOutdated):
			binFailure(w, err)
		case err != nil:
			fileFailure(w, err)
		default:
			httpjson.Respond(w, 200, state)
		}
	}
	route("GET "+path, true, handle)
	route("PUT "+path, true, handle)
}

// cloudProject is a hosted project this account owns that has a synced revision.
type cloudProject struct {
	ID           string `json:"id"`
	Organisation string `json:"organisation"`
}

// cloudProjectRoutes lists the account's synced projects so another device can open them without
// a transfer code while client-side encryption is off.
func (h *HTTP) cloudProjectRoutes(route func(string, bool, http.HandlerFunc)) {
	route("GET /api/v1/hosted-projects", true, func(w http.ResponseWriter, r *http.Request) {
		list := []cloudProject{}
		err := h.service.withFiles(r.Context(), h.raw(r), func(a fileAccess) error {
			rows, err := a.tx.Query(r.Context(), `SELECT h.project_id::text,p.organisation_id::text FROM project_revision_heads h
 JOIN project_owners o ON o.project_id=h.project_id JOIN hosted_projects p ON p.id=h.project_id
 WHERE o.account_id=$1 AND NOT EXISTS (SELECT 1 FROM project_deletions d WHERE d.id=h.project_id)
 ORDER BY h.project_id`, a.account)
			if err != nil {
				return err
			}
			list, err = pgx.CollectRows(rows, pgx.RowToStructByPos[cloudProject])
			return err
		})
		if err != nil {
			identity.Failure(w, err)
			return
		}
		if list == nil {
			list = []cloudProject{}
		}
		httpjson.Respond(w, 200, list)
	})
}
