package projects

import (
	"context"
	"net/http"
	"os"
	"path/filepath"
	"testing"
)

func TestBrowserStorageAndHostingRemoval(t *testing.T) {
	f := newVisibilityFixture(t)
	path := "/api/v1/hosted-projects/" + visibilityProject
	var size struct {
		Bytes int64 `json:"bytes"`
	}
	f.serve(f.request("GET", path+"/storage", f.owner, nil), 200, &size)
	if size.Bytes != 0 {
		t.Fatalf("empty storage: %d", size.Bytes)
	}
	const file = "f11e0000-0000-4000-8000-000000000032"
	f.exec(`INSERT INTO encrypted_files(id,project_id,source_bytes,manifest_bytes,state) VALUES($1,$2,1,17,'committed')`, file, visibilityProject)
	f.serve(f.request("GET", path+"/storage", f.owner, nil), 200, &size)
	if size.Bytes != 34 {
		t.Fatalf("charged bytes: %d", size.Bytes)
	}
	f.serve(f.request("GET", path+"/storage", f.other, nil), 404, nil)
	f.serve(f.request("DELETE", path+"/hosting", f.co, map[string]bool{"confirm": true}), 404, nil)
	f.serve(f.request("DELETE", path+"/hosting", f.owner, map[string]bool{"confirm": false}), 400, nil)
	request := f.request("DELETE", path+"/hosting", f.owner, map[string]bool{"confirm": true})
	request.Header.Del("X-CSRF-Token")
	f.serve(request, http.StatusForbidden, nil)
	f.serve(f.request("DELETE", path+"/hosting", f.owner, map[string]bool{"confirm": true}), 204, nil)
	f.serve(f.request("GET", path+"/visibility", f.owner, nil), 404, nil)
	f.serve(f.request("PUT", path, f.other, map[string]string{"organisation": f.org}), 404, nil)
	var queued bool
	if err := f.admin.QueryRow(context.Background(), `SELECT EXISTS(SELECT 1 FROM hosting_removed_files WHERE id=$1)`, file).Scan(&queued); err != nil || !queued {
		t.Fatalf("cleanup not queued: %v", err)
	}
	root := t.TempDir()
	if err := os.Mkdir(filepath.Join(root, file), 0700); err != nil {
		t.Fatal(err)
	}
	if err := New(f.app, nil).PurgeDeleted(context.Background(), root); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(root, file)); !os.IsNotExist(err) {
		t.Fatalf("file still present: %v", err)
	}
	// Removing hosting is not a trash entry that prevents enabling it again.
	f.serve(f.request("PUT", path, f.owner, map[string]string{"organisation": f.org}), 204, nil)
	f.serve(f.request("GET", path+"/visibility", f.owner, nil), 200, nil)
}

func TestRehostingRetainsFilesThatWereQueuedForCleanup(t *testing.T) {
	f := newVisibilityFixture(t)
	const file = "f11e0000-0000-4000-8000-000000000033"
	path := "/api/v1/hosted-projects/" + visibilityProject
	f.exec(`INSERT INTO encrypted_files(id,project_id,source_bytes,manifest_bytes,state) VALUES($1,$2,1,17,'committed')`, file, visibilityProject)
	f.serve(f.request("DELETE", path+"/hosting", f.owner, map[string]bool{"confirm": true}), 204, nil)
	f.serve(f.request("PUT", path, f.owner, map[string]string{"organisation": f.org}), 204, nil)
	f.serve(f.request("PUT", path+"/files/"+file, f.owner, map[string]int{"sourceBytes": 1, "manifestBytes": 17}), 200, nil)
	root := t.TempDir()
	if err := os.Mkdir(filepath.Join(root, file), 0700); err != nil {
		t.Fatal(err)
	}
	if err := New(f.app, nil).PurgeDeleted(context.Background(), root); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(root, file)); err != nil {
		t.Fatalf("rehosted file was removed: %v", err)
	}
}

func TestHostingRemovalChecksHeadAndRetainedRecovery(t *testing.T) {
	f := newVisibilityFixture(t)
	path := "/api/v1/hosted-projects/" + visibilityProject
	f.exec(`INSERT INTO project_revision_heads(project_id,revision,epoch,salt,ciphertext)
 SELECT id,2,sync_epoch,decode(repeat('01',32),'hex'),decode(repeat('02',32),'hex')
 FROM hosted_projects WHERE id=$1`, visibilityProject)
	var epoch string
	if err := f.admin.QueryRow(context.Background(), `SELECT sync_epoch FROM hosted_projects WHERE id=$1`, visibilityProject).Scan(&epoch); err != nil {
		t.Fatal(err)
	}
	body := func(revision int) map[string]any {
		return map[string]any{"confirm": true, "expectedHead": map[string]any{"epoch": epoch, "revision": revision}}
	}
	for _, input := range []any{map[string]bool{"confirm": true}, body(1)} {
		var denial map[string]string
		f.serve(f.request("DELETE", path+"/hosting", f.owner, input), 409, &denial)
		if denial["error"] != "stale_revision" {
			t.Fatalf("stale head denial: %v", denial)
		}
	}
	const first = "b1000000-0000-4000-8000-000000000001"
	const second = "b1000000-0000-4000-8000-000000000002"
	const extra = "b1000000-0000-4000-8000-000000000003"
	withTransfer := func(transfer map[string]int64) map[string]any {
		input := body(2)
		input["binTransfer"] = transfer
		return input
	}
	assertRefused := func(input any, code string) {
		t.Helper()
		var denial map[string]string
		f.serve(f.request("DELETE", path+"/hosting", f.owner, input), 409, &denial)
		if denial["error"] != code {
			t.Fatalf("expected %s, got %v", code, denial)
		}
	}
	f.serve(f.request("DELETE", path+"/hosting", f.owner, withTransfer(nil)), 400, nil)
	assertRefused(withTransfer(map[string]int64{extra: 1}), "incomplete_recovery")
	f.exec(`INSERT INTO bin_entries (deletion_id,project_id,entity_kind,entity_id,deleted_at,
 recover_until,manifest_schema,manifest_sha256,source_revision,operation_id,logical_bytes,chunk_count,
 display_salt,display_ciphertext,manifest_salt,manifest_ciphertext,version)
 SELECT deletion_id,$1,'object',gen_random_uuid(),clock_timestamp(),
 clock_timestamp()+interval '1 hour',1,repeat('a',64),2,gen_random_uuid(),0,1,
 decode(repeat('01',32),'hex'),decode(repeat('01',32),'hex'),
 decode(repeat('01',32),'hex'),decode(repeat('01',32),'hex'),version
 FROM (VALUES ($2::uuid,1),($3::uuid,2)) AS entries(deletion_id,version)`, visibilityProject, first, second)
	assertRefused(body(2), "incomplete_recovery")
	assertRefused(withTransfer(map[string]int64{first: 1}), "incomplete_recovery")
	assertRefused(withTransfer(map[string]int64{first: 1, second: 2, extra: 1}), "incomplete_recovery")
	assertRefused(withTransfer(map[string]int64{first: 1, extra: 1}), "incomplete_recovery")
	assertRefused(withTransfer(map[string]int64{first: 1, second: 1}), "stale_revision")
	f.serve(f.request("GET", path+"/visibility", f.owner, nil), 200, nil)
	f.serve(f.request("DELETE", path+"/hosting", f.owner, withTransfer(map[string]int64{first: 1, second: 2})), 204, nil)
	var retained int
	if err := f.admin.QueryRow(context.Background(), `SELECT count(*) FROM bin_entries WHERE project_id=$1`, visibilityProject).Scan(&retained); err != nil || retained != 0 {
		t.Fatalf("Bin entries after hosting removal: %d, %v", retained, err)
	}
}
