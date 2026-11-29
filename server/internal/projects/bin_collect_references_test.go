package projects

import "testing"

func (f *binFixture) commitLegacyRevision() {
	f.t.Helper()
	next := f.head()
	next.SourceRevision, next.ReferencedAssets = next.Expected, nil
	f.ok(f.access(func(a fileAccess) error {
		_, err := a.projectRevision(f.ctx, f.project, next)
		return err
	}))
	f.assert("SELECT referenced_assets IS NULL FROM project_revision_heads WHERE project_id=$1", f.project)
}

func TestPostgresBinCollectionAfterUnrelatedEdits(t *testing.T) {
	for _, expire := range []bool{false, true} {
		t.Run(map[bool]string{false: "purge", true: "expiry"}[expire], func(t *testing.T) {
			f := newBinFixture(t)
			photo, live := f.photo(), f.photo()
			entry := f.trash("surface", []string{photo}, []string{photo})
			f.commitRevision(live)
			f.commitRevision(live)
			if expire {
				f.exec("UPDATE bin_entries SET recover_until=clock_timestamp() WHERE deletion_id=$1", entry)
				f.worker()
			} else {
				f.ok(f.run(f.finish("purge", nil, entry)))
			}
			f.due(photo)
			f.worker()
			f.assert("SELECT state='cancelled' FROM encrypted_files WHERE id=$1", photo)
			f.assert("SELECT NOT EXISTS(SELECT 1 FROM bin_collections WHERE asset_id=$1)", photo)
			f.photoReadable(live)
			f.ok(f.service.CleanExpiredFiles(f.ctx, f.objects.Root))
			f.worker()
			f.ok(f.service.CleanExpiredFiles(f.ctx, f.objects.Root))
			f.assert("SELECT NOT EXISTS(SELECT 1 FROM encrypted_files WHERE id=$1)", photo)
			f.photoReadable(live)
		})
	}
}

func TestPostgresBinCollectionKeepsCurrentHeadPhoto(t *testing.T) {
	f := newBinFixture(t)
	photo := f.photo()
	entry := f.trash("surface", []string{photo}, []string{photo})
	f.ok(f.run(f.finish("purge", nil, entry)))
	// A cover, a restored graph, or a conflict review may reference the ID again.
	f.commitRevision(photo)
	f.due(photo)
	f.worker()
	f.ok(f.service.CleanExpiredFiles(f.ctx, f.objects.Root))
	f.assert("SELECT NOT EXISTS(SELECT 1 FROM bin_collections WHERE asset_id=$1)", photo)
	f.photoReadable(photo)
}

func TestPostgresBinCollectionUnknownHeadKeepsPhoto(t *testing.T) {
	for _, missing := range []bool{false, true} {
		t.Run(map[bool]string{false: "older-row", true: "missing-head"}[missing], func(t *testing.T) {
			f := newBinFixture(t)
			photo := f.photo()
			entry := f.trash("surface", []string{photo}, []string{photo})
			f.ok(f.run(f.finish("purge", nil, entry)))
			// An additive migration leaves older heads NULL, even at the trash revision.
			f.exec("UPDATE project_revision_heads SET referenced_assets=NULL WHERE project_id=$1", f.project)
			if missing {
				f.exec("DELETE FROM project_revision_heads WHERE project_id=$1", f.project)
			}
			f.due(photo)
			f.worker()
			f.ok(f.service.CleanExpiredFiles(f.ctx, f.objects.Root))
			f.photoReadable(photo)
		})
	}
}

func TestPostgresBinCollectionRetryRechecksHead(t *testing.T) {
	for _, live := range []bool{false, true} {
		t.Run(map[bool]string{false: "unrelated-edit", true: "referenced-again"}[live], func(t *testing.T) {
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
			// A crash before commit must roll back the tombstone and queue removal.
			f.ok(tx.Rollback(f.ctx))
			f.photoReadable(photo)
			f.assert("SELECT EXISTS(SELECT 1 FROM bin_collections WHERE asset_id=$1)", photo)
			if live {
				f.commitRevision(photo)
			} else {
				f.commitRevision()
			}
			f.worker()
			f.ok(f.service.CleanExpiredFiles(f.ctx, f.objects.Root))
			f.worker()
			if live {
				f.photoReadable(photo)
			} else {
				f.assert("SELECT NOT EXISTS(SELECT 1 FROM encrypted_files WHERE id=$1)", photo)
			}
		})
	}
}
