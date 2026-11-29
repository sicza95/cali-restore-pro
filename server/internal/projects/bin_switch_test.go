package projects

import (
	"encoding/json"
	"net/http"
	"testing"
)

func TestPostgresBinWritesSwitch(t *testing.T) {
	f := newBinFixture(t)
	toRestore := f.trash("object", nil, nil)
	toPurge := f.trash("object", nil, nil)
	newTrash := f.trashCommand("object", nil, nil)
	f.ok(f.stage(newTrash.Trash.DeletionID))
	f.service = NewWithBin(f.service.pool, f.service.accounts, BinOptions{Collection: true})
	catalog := f.catalog()
	if catalog.Writes || len(catalog.Entries) != 2 {
		t.Fatalf("catalog: %+v", catalog)
	}
	operations := "/api/v1/hosted-projects/" + f.project + "/bin/operations"
	cmd, err := json.Marshal(newTrash)
	f.ok(err)
	assertWritesDisabled(t, f.request(http.MethodPost, operations, cmd).Code)
	f.want(f.run(newTrash), errBinWritesDisabled)
	body := []byte("new staged chunk")
	stage, err := json.Marshal(map[string]any{"sha256": binFixtureDigest(body), "body": body})
	f.ok(err)
	deletion := f.id()
	staging := "/api/v1/hosted-projects/" + f.project + "/bin/staging/" + deletion + "/0"
	response := f.request(http.MethodPut, staging, stage)
	assertWritesDisabled(t, response.Code)
	var failure map[string]string
	f.ok(json.Unmarshal(response.Body.Bytes(), &failure))
	if failure["error"] != "bin_writes_disabled" {
		t.Fatalf("staging failure: %v", failure)
	}
	f.assert("SELECT NOT EXISTS(SELECT 1 FROM bin_chunks WHERE deletion_id=$1)", deletion)
	f.assert("SELECT NOT EXISTS(SELECT 1 FROM bin_entries WHERE deletion_id=$1)", newTrash.Trash.DeletionID)
	f.assert("SELECT NOT EXISTS(SELECT 1 FROM bin_receipts WHERE operation_id=$1)", newTrash.OperationID)
	f.assert("SELECT revision=2 FROM project_revision_heads WHERE project_id=$1", f.project)
	detail := f.request(http.MethodGet, "/api/v1/bin/"+toRestore, nil)
	chunk := f.request(http.MethodGet, "/api/v1/bin/"+toRestore+"/chunks/0", nil)
	if detail.Code != http.StatusOK || chunk.Code != http.StatusOK {
		t.Fatalf("detail %d, chunk %d", detail.Code, chunk.Code)
	}
	restore := f.finish("restore", f.head(), toRestore)
	f.ok(f.run(restore))
	f.ok(f.run(f.finish("purge", nil, toPurge)))
	f.assert("SELECT count(*)=2 FROM bin_fences WHERE deletion_id IN ($1,$2)", toRestore, toPurge)
	receipt := f.request(http.MethodGet, operations+"/"+restore.OperationID+"?digest="+restore.Digest, nil)
	if receipt.Code != http.StatusOK {
		t.Fatalf("operation lookup: %d %s", receipt.Code, receipt.Body)
	}
}

func assertWritesDisabled(t *testing.T, status int) {
	t.Helper()
	if status != http.StatusServiceUnavailable {
		t.Fatalf("Bin write HTTP status: %d", status)
	}
}

func TestPostgresBinPhysicalCleanupSwitch(t *testing.T) {
	f := newBinFixture(t)
	liveProject := f.project
	requestedPhoto, expiredPhoto := f.photo(), f.photo()
	requested := f.trash("object", []string{requestedPhoto}, []string{requestedPhoto})
	expired := f.trash("surface", []string{expiredPhoto}, []string{expiredPhoto})
	f.service = NewWithBin(f.service.pool, f.service.accounts, BinOptions{Writes: true})
	f.ok(f.run(f.finish("purge", nil, requested)))
	f.assert("SELECT state='purged' FROM bin_entries WHERE deletion_id=$1", requested)
	f.assert("SELECT state='purged' FROM bin_fences WHERE deletion_id=$1", requested)
	f.due(requestedPhoto)
	f.exec("UPDATE bin_entries SET recover_until=clock_timestamp() WHERE deletion_id=$1", expired)

	protected := f.newProject()
	f.project = protected
	childPhoto := f.photo()
	child := f.trash("object", []string{childPhoto}, []string{childPhoto})
	projectBin := f.trash("project", nil, nil)
	f.ok(f.run(f.finish("purge", nil, projectBin)))
	f.assert("SELECT deletion_id=$2 FROM bin_collections WHERE asset_id=$1", childPhoto, child)
	f.assert("SELECT state='purged' AND purge_reason='project_purged' FROM bin_entries WHERE deletion_id=$1", child)
	legacy := f.newProject()
	queuedOnly := f.newProject()
	f.exec(`INSERT INTO project_deletions(id,recover_until) VALUES($1,clock_timestamp()),($2,clock_timestamp())`, legacy, queuedOnly)
	f.exec(`INSERT INTO bin_collections(asset_id,project_id,deletion_id,committed_revision,not_before) VALUES($1,$2,$3,1,clock_timestamp())`, f.id(), queuedOnly, f.id())

	f.project = liveProject
	f.worker()
	f.assert("SELECT NOT EXISTS(SELECT 1 FROM hosted_projects WHERE id=$1)", legacy)
	f.assert("SELECT count(*)=2 FROM hosted_projects WHERE id IN ($1,$2)", protected, queuedOnly)
	f.assert("SELECT state='retained' FROM bin_entries WHERE deletion_id=$1", expired)
	f.assert("SELECT count(*)=3 FROM bin_chunks WHERE deletion_id IN ($1,$2,$3)", requested, expired, child)
	f.assert("SELECT count(*)=3 FROM bin_pins WHERE deletion_id IN ($1,$2,$3)", requested, expired, child)
	f.assert("SELECT count(*)=2 FROM bin_collections WHERE asset_id IN ($1,$2)", requestedPhoto, childPhoto)
	f.photoReadable(requestedPhoto)
	f.photoReadable(expiredPhoto)
	checkExpiredBinEntry(t, f, expired)
	f.want(f.run(f.finish("restore", f.head(), expired)), errBinExpired)
	for _, entry := range f.catalog().Entries {
		if entry.ProjectID == protected {
			t.Fatalf("terminal project resurfaced as a legacy deletion: %+v", entry)
		}
	}

	f.service = New(f.service.pool, f.service.accounts)
	f.worker()
	f.assert("SELECT state='purged' AND purge_reason='expired' FROM bin_entries WHERE deletion_id=$1", expired)
	// The later trash moved the head past the one that claimed requestedPhoto, so it stays.
	f.assert("SELECT state='committed' FROM encrypted_files WHERE id=$1", requestedPhoto)
	f.assert("SELECT NOT EXISTS(SELECT 1 FROM bin_collections WHERE asset_id=$1)", requestedPhoto)
	f.assert("SELECT deletion_id=$2 AND not_before>clock_timestamp() FROM bin_collections WHERE asset_id=$1", expiredPhoto, expired)
	f.due(expiredPhoto)
	f.worker()
	f.assert("SELECT state='cancelled' FROM encrypted_files WHERE id=$1", expiredPhoto)
	f.assert("SELECT NOT EXISTS(SELECT 1 FROM hosted_projects WHERE id IN ($1,$2))", protected, queuedOnly)
	f.assert("SELECT NOT EXISTS(SELECT 1 FROM bin_chunks WHERE deletion_id IN ($1,$2,$3))", requested, expired, child)
}

func TestPostgresBinSurvivesAccountForgetting(t *testing.T) {
	f := newBinFixture(t)
	liveProject, survivorSession := f.project, f.session
	departing, departingSession := f.account("departing")
	f.exec("INSERT INTO organisation_members(organisation_id,account_id,role) VALUES($1,$2,'admin')", f.org, departing)
	photo := f.photo()
	f.session = departingSession
	retained := f.trash("object", []string{photo}, nil)
	f.project = f.newProject()
	projectBin := f.trash("project", nil, nil)
	purge := f.finish("purge", nil, projectBin)
	f.ok(f.run(purge))
	f.assert("SELECT purge_issuer=$2 FROM bin_receipts WHERE operation_id=$1", purge.OperationID, departing)
	f.ok(f.service.withFileLock(f.ctx, f.session, lifecycleWriteLock, func(a fileAccess) error {
		_, err := a.deleteAccount(f.ctx, departing, true, false)
		return err
	}))
	f.worker()
	f.assert("SELECT NOT EXISTS(SELECT 1 FROM accounts WHERE id=$1)", departing)
	f.assert("SELECT purged_at IS NOT NULL FROM account_deletions WHERE id=$1", departing)
	f.assert("SELECT deleted_by IS NULL AND state='retained' FROM bin_entries WHERE deletion_id=$1", retained)
	f.assert("SELECT purge_issuer IS NULL FROM bin_receipts WHERE operation_id=$1", purge.OperationID)
	f.assert("SELECT state='purged' FROM bin_fences WHERE deletion_id=$1", projectBin)
	f.assert("SELECT staged_by IS NULL AND committed FROM bin_chunks WHERE deletion_id=$1", retained)
	f.assert("SELECT NOT exclusive FROM bin_pins WHERE asset_id=$1 AND deletion_id=$2", photo, retained)
	f.project, f.session = liveProject, survivorSession
	f.ok(f.access(func(a fileAccess) error {
		detail, err := a.binDetail(f.ctx, retained)
		if err == nil && (detail.DeletedBy != nil || len(detail.Manifest.Ciphertext) == 0) {
			t.Fatalf("retained detail: %+v", detail)
		}
		return err
	}))
	f.ok(f.access(func(a fileAccess) error {
		_, err := a.binChunk(f.ctx, retained, 0)
		return err
	}))
	f.ok(f.run(f.finish("restore", f.head(), retained)))
	f.photoReadable(photo)
}
