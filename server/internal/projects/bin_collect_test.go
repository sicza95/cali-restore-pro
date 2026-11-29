package projects

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestPostgresBinSharedPhotoStaysReadable(t *testing.T) {
	f := newBinFixture(t)
	photo := f.photo()
	shared := f.trash("surface", []string{photo}, nil)
	exclusive := f.trash("surface", []string{photo}, []string{photo})
	f.ok(f.run(f.finish("purge", nil, exclusive)))
	f.due(photo)
	f.worker()
	f.assert("SELECT NOT EXISTS(SELECT 1 FROM bin_collections WHERE asset_id=$1)", photo)
	f.photoReadable(photo)
	f.ok(f.run(f.finish("restore", f.head(), shared)))
	f.photoReadable(photo)
}

func TestPostgresBinRestoreInvalidatesExclusiveClaims(t *testing.T) {
	f := newBinFixture(t)
	photo := f.photo()
	s1 := f.trash("surface", []string{photo}, nil)
	s2 := f.trash("surface", []string{photo}, []string{photo})
	f.assert("SELECT exclusive FROM bin_pins WHERE deletion_id=$1 AND asset_id=$2", s2, photo)
	// An older collection job for the same photo must also be cancelled.
	f.exec("INSERT INTO bin_collections(asset_id,project_id,deletion_id,committed_revision,not_before) VALUES($1,$2,$3,2,clock_timestamp())",
		photo, f.project, f.id())
	f.ok(f.run(f.finish("restore", f.head(), s1)))
	f.assert("SELECT NOT exclusive FROM bin_pins WHERE deletion_id=$1 AND asset_id=$2", s2, photo)
	f.assert("SELECT NOT EXISTS(SELECT 1 FROM bin_collections WHERE asset_id=$1)", photo)
	f.ok(f.run(f.finish("purge", nil, s2)))
	f.assert("SELECT NOT EXISTS(SELECT 1 FROM bin_collections WHERE asset_id=$1)", photo)
	f.worker()
	f.photoReadable(photo)
}

func TestPostgresBinCollectionGraceAndFileCleanup(t *testing.T) {
	f := newBinFixture(t)
	photo := f.photo()
	entry := f.trash("object", []string{photo}, []string{photo})
	f.ok(f.run(f.finish("purge", nil, entry)))
	f.assert(`SELECT c.deletion_id=$2 AND c.attempts=0 AND c.not_before>clock_timestamp()
 AND c.not_before<=c.queued_at+interval '1 hour' AND c.committed_revision=e.committed_revision AND e.committed_revision=h.revision
 FROM bin_collections c JOIN bin_entries e ON e.deletion_id=c.deletion_id JOIN project_revision_heads h ON h.project_id=e.project_id
 WHERE c.asset_id=$1`, photo, entry)
	f.worker()
	f.photoReadable(photo)
	f.due(photo)
	f.worker()
	f.assert("SELECT state='cancelled' AND expires_at<=clock_timestamp() FROM encrypted_files WHERE id=$1", photo)
	f.assert("SELECT NOT EXISTS(SELECT 1 FROM bin_collections WHERE asset_id=$1)", photo)
	dir := filepath.Join(f.objects.Root, photo)
	_, err := os.Stat(dir)
	f.ok(err)
	cmd := f.trashCommand("object", []string{photo}, []string{photo})
	f.ok(f.stage(cmd.Trash.DeletionID))
	f.want(f.run(cmd), errBinIncomplete)
	f.ok(f.service.CleanExpiredFiles(f.ctx, f.objects.Root))
	if _, err := os.Stat(dir); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("object directory after cleanup: %v", err)
	}
	f.assert("SELECT NOT EXISTS(SELECT 1 FROM encrypted_files WHERE id=$1)", photo)
	f.ok(f.service.CleanExpiredFiles(f.ctx, f.objects.Root))
}

func TestPostgresBinCollectionSurvivesObjectArchiveReplay(t *testing.T) {
	f := newBinFixture(t)
	photo := f.photo()
	trash := f.trashCommand("object", []string{photo}, []string{photo})
	deletion := trash.Trash.DeletionID
	f.ok(f.stage(deletion))
	f.ok(f.run(trash))

	// Archive the actual object files before the collection worker can touch them.
	dir := filepath.Join(f.objects.Root, photo)
	files, err := os.ReadDir(dir)
	f.ok(err)
	if len(files) == 0 {
		t.Fatal("empty object directory")
	}
	archive := make(map[string][]byte, len(files))
	for _, file := range files {
		body, err := os.ReadFile(filepath.Join(dir, file.Name()))
		f.ok(err)
		archive[file.Name()] = body
	}

	purge := f.finish("purge", nil, deletion)
	f.ok(f.run(purge))
	f.due(photo)
	f.worker()
	f.assert("SELECT state='cancelled' FROM encrypted_files WHERE id=$1", photo)
	f.ok(f.service.CleanExpiredFiles(f.ctx, f.objects.Root))
	_, err = os.Stat(dir)
	f.want(err, os.ErrNotExist)

	// The restored archive can bring back bytes, but current PostgreSQL remains authoritative.
	f.ok(os.Mkdir(dir, 0700))
	for name, body := range archive {
		f.ok(os.WriteFile(filepath.Join(dir, name), body, 0600))
	}
	f.ok(f.service.VerifyRestoredObjects(f.ctx, f.objects.Root))
	_, err = os.Stat(dir)
	f.want(err, os.ErrNotExist)
	f.assert("SELECT NOT EXISTS(SELECT 1 FROM encrypted_files WHERE id=$1)", photo)
	f.assert("SELECT NOT EXISTS(SELECT 1 FROM encrypted_parts WHERE file_id=$1)", photo)
	f.assert("SELECT state='purged' AND digest=$2 FROM bin_fences WHERE deletion_id=$1", deletion, purge.Digest)

	f.want(f.run(f.finish("restore", f.head(), deletion)), errBinNotRetained)
	// A fresh operation and deletion identity for the same entity must hit the fence,
	// independently of receipts, missing assets and the original entry's terminal state.
	replay := f.trashCommand("object", nil, nil)
	replay.Trash.EntityID = trash.Trash.EntityID
	f.ok(f.stage(replay.Trash.DeletionID))
	f.want(f.run(replay), errBinNotRetained)
	f.assert("SELECT NOT EXISTS(SELECT 1 FROM bin_entries WHERE deletion_id=$1)", replay.Trash.DeletionID)
	f.assert("SELECT revision=1 FROM project_revision_heads WHERE project_id=$1", f.project)
}

func TestPostgresBinCollectionRollbackAndNewPin(t *testing.T) {
	f := newBinFixture(t)
	photo := f.photo()
	entry := f.trash("object", []string{photo}, []string{photo})
	f.ok(f.run(f.finish("purge", nil, entry)))
	f.due(photo)
	tx, err := f.service.pool.Begin(f.ctx)
	f.ok(err)
	defer tx.Rollback(f.ctx)
	_, err = tx.Exec(f.ctx, lifecycleWriteLock)
	f.ok(err)
	f.ok(collectBinAssets(f.ctx, tx))
	var state string
	f.ok(tx.QueryRow(f.ctx, "SELECT state FROM encrypted_files WHERE id=$1", photo).Scan(&state))
	if state != "cancelled" {
		t.Fatalf("collection did not reach the tombstone: %s", state)
	}
	f.ok(tx.Rollback(f.ctx))
	f.photoReadable(photo)
	f.assert("SELECT attempts=0 FROM bin_collections WHERE asset_id=$1", photo)

	// Inject a pin between attempts so the worker itself must reject the job.
	// The new trash moves the head; pretend the job matches it so the pin decides.
	retained := f.trash("object", nil, nil)
	f.exec("INSERT INTO bin_pins(asset_id,deletion_id) VALUES($1,$2)", photo, retained)
	f.exec("UPDATE bin_collections SET committed_revision=(SELECT revision FROM project_revision_heads WHERE project_id=$2) WHERE asset_id=$1",
		photo, f.project)
	f.worker()
	f.assert("SELECT NOT EXISTS(SELECT 1 FROM bin_collections WHERE asset_id=$1)", photo)
	f.photoReadable(photo)
	f.ok(f.run(f.finish("restore", f.head(), retained)))
}

// A revision committed after the trash may reference the photo again, for
// example a device publishing its own copy after a sync conflict. The server
// cannot read the graph, so the claim no longer holds and the photo stays.
func TestPostgresBinCollectionKeepsPhotoAfterLaterRevision(t *testing.T) {
	f := newBinFixture(t)
	photo := f.photo()
	entry := f.trash("surface", []string{photo}, []string{photo})
	f.commitRevision()
	f.ok(f.run(f.finish("purge", nil, entry)))
	f.assert("SELECT committed_revision=1 FROM bin_collections WHERE asset_id=$1", photo)
	f.due(photo)
	f.worker()
	f.assert("SELECT NOT EXISTS(SELECT 1 FROM bin_collections WHERE asset_id=$1)", photo)
	f.assert("SELECT state='committed' FROM encrypted_files WHERE id=$1", photo)
	f.ok(f.service.CleanExpiredFiles(f.ctx, f.objects.Root))
	f.photoReadable(photo)

	// Expiry takes the same path as a requested purge.
	other := f.photo()
	expired := f.trash("object", []string{other}, []string{other})
	f.commitRevision()
	f.exec("UPDATE bin_entries SET recover_until=clock_timestamp() WHERE deletion_id=$1", expired)
	f.worker()
	f.assert("SELECT state='purged' FROM bin_entries WHERE deletion_id=$1", expired)
	f.due(other)
	f.worker()
	f.assert("SELECT NOT EXISTS(SELECT 1 FROM bin_collections WHERE asset_id=$1)", other)
	f.photoReadable(other)
}

func TestPostgresBinCollectionPostponesForLifecycleLease(t *testing.T) {
	f := newBinFixture(t)
	photo := f.photo()
	entry := f.trash("object", []string{photo}, []string{photo})
	f.ok(f.run(f.finish("purge", nil, entry)))
	staging := f.id()
	f.ok(f.stage(staging))
	f.due(photo)
	f.worker()
	f.assert("SELECT attempts=1 AND not_before>clock_timestamp() FROM bin_collections WHERE asset_id=$1", photo)
	f.photoReadable(photo)
	f.exec("DELETE FROM bin_chunks WHERE deletion_id=$1", staging)
	f.exec("INSERT INTO project_deletions(id,recover_until) VALUES($1,clock_timestamp()+interval '1 day')", f.project)
	f.due(photo)
	f.worker()
	f.assert("SELECT attempts=2 AND not_before>clock_timestamp() FROM bin_collections WHERE asset_id=$1", photo)
	f.assert("SELECT state='committed' FROM encrypted_files WHERE id=$1", photo)
}

func TestPostgresBinNewPinSupersedesQueuedCollection(t *testing.T) {
	f := newBinFixture(t)
	photo := f.photo()
	old := f.trash("object", []string{photo}, []string{photo})
	f.ok(f.run(f.finish("purge", nil, old)))
	f.due(photo)
	current := f.trash("object", []string{photo}, nil)
	f.ok(f.run(f.finish("purge", nil, current)))
	f.assert("SELECT NOT EXISTS(SELECT 1 FROM bin_collections WHERE asset_id=$1)", photo)
	f.worker()
	f.photoReadable(photo)
}

func TestPostgresBinCollectionRejectsInvalidClaims(t *testing.T) {
	f := newBinFixture(t)
	photo := f.photo()
	for _, cmd := range []binCommand{
		f.trashCommand("project", []string{photo}, []string{photo}),
		f.trashCommand("object", []string{photo}, []string{f.id()}),
	} {
		if validBinCommand(cmd) {
			t.Fatal("invalid exclusive claim accepted")
		}
		f.want(f.run(cmd), errBinIncomplete)
	}
	f.assert("SELECT NOT EXISTS(SELECT 1 FROM bin_entries)")
}
