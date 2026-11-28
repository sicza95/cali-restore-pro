package projects

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/sicza95/cali-restore-pro/server/internal/identity"
	"github.com/sicza95/cali-restore-pro/server/internal/identity/sessiontoken"
	"github.com/sicza95/cali-restore-pro/server/internal/testdb"
)

func TestPostgresProjectDeletionReceipts(t *testing.T) {
	admin, app := testdb.New(t)
	ctx := context.Background()
	ids, err := identity.New(app)
	if err != nil {
		t.Fatal(err)
	}
	s := New(app, ids)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := admin.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	account := func(email string) (id, raw string) {
		t.Helper()
		if err := admin.QueryRow(ctx, `INSERT INTO accounts(email,password_hash,state,server_features,quota_mib)
 VALUES($1,'synthetic hash','active',true,10) RETURNING id`, email).Scan(&id); err != nil {
			t.Fatal(err)
		}
		raw = sessiontoken.New()
		exec("INSERT INTO sessions(account_id,token_digest) VALUES($1,$2)", id, sessiontoken.Digest(raw))
		return
	}
	host, hostSession := account("receipt-host@example.test")
	owner, ownerSession := account("receipt-owner@example.test")
	_, outsiderSession := account("receipt-outsider@example.test")
	const project = "c0ffee00-0000-4000-8000-0000000000d1"
	const other = "c0ffee00-0000-4000-8000-0000000000d2"
	const deletedOp = "c1000000-0000-4000-8000-000000000011"
	const unknownOp = "c1000000-0000-4000-8000-000000000012"
	const purgeOp = "c1000000-0000-4000-8000-000000000013"
	const recoverOp = "c1000000-0000-4000-8000-000000000014"
	exec(`WITH created AS (INSERT INTO hosted_projects(id,host_id) VALUES($1,$3),($2,$3) RETURNING id,host_id)
 INSERT INTO project_owners(project_id,account_id) SELECT id,host_id FROM created`, project, other, host)
	exec(`INSERT INTO project_owners(project_id,account_id) VALUES($1,$2)`, project, owner)

	wantStatus := func(got *deletionStatus, err error, want deletionStatus) {
		t.Helper()
		if err != nil || got == nil || got.ID != want.ID || !got.RecoverUntil.Equal(want.RecoverUntil) ||
			!got.BackupExpiresAt.Equal(want.BackupExpiresAt) {
			t.Fatalf("deletion status: got %+v (%v), want %+v", got, err, want)
		}
	}
	wantError := func(err, want error) {
		t.Helper()
		if !errors.Is(err, want) {
			t.Fatalf("got %v, want %v", err, want)
		}
	}
	deleted, err := s.changeProjectDeletion(ctx, hostSession, project, "delete", deletedOp)
	if err != nil || deleted.ID != project || deleted.RecoverUntil.IsZero() || deleted.BackupExpiresAt.IsZero() {
		t.Fatalf("delete: %+v %v", deleted, err)
	}
	found, err := s.lookupProjectDeletion(ctx, ownerSession, project, "delete", deletedOp)
	wantStatus(found, err, deleted)
	if _, err := s.changeProjectDeletion(ctx, ownerSession, project, "recover", ""); err != nil {
		t.Fatalf("recover as another owner: %v", err)
	}
	replayed, err := s.changeProjectDeletion(ctx, hostSession, project, "delete", deletedOp)
	wantStatus(&replayed, err, deleted)
	var stillDeleted bool
	if err := admin.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM project_deletions WHERE id=$1)`, project).
		Scan(&stillDeleted); err != nil || stillDeleted {
		t.Fatalf("project deleted again: %t (%v)", stillDeleted, err)
	}
	if found, err := s.lookupProjectDeletion(ctx, hostSession, project, "delete", unknownOp); found != nil || err != nil {
		t.Fatalf("unknown receipt: %+v %v", found, err)
	}
	for _, test := range []struct{ project, action string }{
		{project, "purge"},
		{other, "delete"},
	} {
		_, err := s.lookupProjectDeletion(ctx, hostSession, test.project, test.action, deletedOp)
		wantError(err, errBinDigestMismatch)
		_, err = s.changeProjectDeletion(ctx, hostSession, test.project, test.action, deletedOp)
		wantError(err, errBinDigestMismatch)
	}
	_, err = s.lookupProjectDeletion(ctx, outsiderSession, project, "delete", deletedOp)
	wantError(err, errFileMissing)

	const origin = "https://test.example"
	auth := identity.NewHTTP(ids, origin, false)
	mux := http.NewServeMux()
	NewHTTP(auth, s).Register(mux)
	path := "/api/v1/hosted-projects/" + project + "/deletion"
	request := func(method, suffix, raw, body string, status int) *httptest.ResponseRecorder {
		t.Helper()
		r := httptest.NewRequest(method, path+suffix, strings.NewReader(body))
		r.AddCookie(&http.Cookie{Name: auth.CookieName(), Value: raw})
		r.Header.Set("Origin", origin)
		r.Header.Set("Content-Type", "application/json")
		r.Header.Set("X-CSRF-Token", sessiontoken.CSRF(raw))
		w := httptest.NewRecorder()
		mux.ServeHTTP(w, r)
		if w.Code != status {
			t.Fatalf("%s %s: got %d, want %d: %s", method, suffix, w.Code, status, w.Body.String())
		}
		return w
	}
	receipt := "/operations/" + deletedOp
	w := request("GET", receipt+"?action=delete", hostSession, "", 200)
	var status deletionStatus
	err = json.Unmarshal(w.Body.Bytes(), &status)
	wantStatus(&status, err, deleted)
	w = request("GET", "/operations/"+unknownOp+"?action=delete", hostSession, "", 204)
	if w.Header().Get("Cache-Control") != "no-store" {
		t.Fatal("missing no-store on absent receipt")
	}
	w = request("GET", receipt+"?action=purge", hostSession, "", 409)
	if strings.TrimSpace(w.Body.String()) != `{"error":"digest_mismatch"}` {
		t.Fatalf("unexpected mismatch response: %s", w.Body.String())
	}
	request("GET", receipt+"?action=delete", outsiderSession, "", 404)
	request("GET", receipt+"?action=invalid", hostSession, "", 400)
	request("GET", "/operations/invalid?action=delete", hostSession, "", 400)
	request("POST", "", hostSession, `{"action":"delete","confirm":true,"operationId":""}`, 400)

	request("POST", "", hostSession, `{"action":"delete","confirm":true,"operationId":"`+unknownOp+`"}`, 200)
	recoverBody := `{"action":"recover","confirm":true,"operationId":"` + recoverOp + `"}`
	request("POST", "", ownerSession, recoverBody, 204)
	request("POST", "", ownerSession, recoverBody, 204)
	request("GET", "/operations/"+recoverOp+"?action=recover", hostSession, "", 200)

	purged, err := s.changeProjectDeletion(ctx, hostSession, project, "purge", purgeOp)
	if err != nil {
		t.Fatal(err)
	}
	exec(`DELETE FROM hosted_projects WHERE id=$1`, project)
	exec(`UPDATE project_deletions SET purged_at=clock_timestamp() WHERE id=$1`, project)
	found, err = s.lookupProjectDeletion(ctx, hostSession, project, "purge", purgeOp)
	wantStatus(found, err, purged)
	_, err = s.lookupProjectDeletion(ctx, ownerSession, project, "purge", purgeOp)
	wantError(err, errFileMissing)
	_, err = s.lookupProjectDeletion(ctx, hostSession, project, "delete", deletedOp)
	wantError(err, errFileMissing)
}
