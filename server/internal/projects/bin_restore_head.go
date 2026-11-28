package projects

import (
	"context"
	"net/http"

	"github.com/sicza95/cali-restore-pro/server/internal/httpjson"
)

// A child restore may need the sealed head behind a project deletion gate.
// Ordinary revision reads stay hidden; this read requires a retained, restorable Bin entry.
func (a fileAccess) binRestoreHead(ctx context.Context, deletion string) (revisionState, error) {
	entry, err := a.binDetail(ctx, deletion)
	if err != nil {
		return revisionState{}, err
	}
	if entry.EntityKind == "project" {
		return revisionState{}, errBinForbidden
	}
	if capability := entry.Capabilities["restore"]; !capability.Allowed {
		return revisionState{}, &binError{capability.Reason}
	}
	return a.revisionHead(ctx, entry.ProjectID, nil, true)
}

func (h *HTTP) readBinRestoreHead(w http.ResponseWriter, r *http.Request) {
	deletion := r.PathValue("deletion")
	if !httpjson.UUID(deletion) {
		binFailure(w, errFileMissing)
		return
	}
	var result revisionState
	err := h.service.withFiles(r.Context(), h.raw(r), func(a fileAccess) error {
		var err error
		result, err = a.binRestoreHead(r.Context(), deletion)
		return err
	})
	if err != nil {
		binFailure(w, err)
		return
	}
	httpjson.Respond(w, http.StatusOK, result)
}
