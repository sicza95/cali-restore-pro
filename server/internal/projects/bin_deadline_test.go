package projects

import (
	"testing"
	"time"
)

func TestPostgresBinDeadlinesBeforeWorker(t *testing.T) {
	for _, kind := range []string{"object", "project", "legacy"} {
		t.Run(kind, func(t *testing.T) {
			f := newBinFixture(t)
			var deletion string
			var head *revisionWrite
			if kind == "legacy" {
				deletion = f.project
				f.exec("INSERT INTO project_deletions(id,recover_until) VALUES($1,clock_timestamp())", f.project)
			} else {
				deletion = f.trash(kind, nil, nil)
				if kind == "project" {
					f.exec("UPDATE project_deletions SET recover_until=clock_timestamp() WHERE id=$1", f.project)
				} else {
					f.exec("UPDATE bin_entries SET recover_until=clock_timestamp() WHERE deletion_id=$1", deletion)
					head = f.head()
				}
			}
			checkExpiredBinEntry(t, f, deletion)
			f.want(f.run(f.finish("restore", head, deletion)), errBinExpired)
			f.assert("SELECT NOT EXISTS(SELECT 1 FROM bin_fences WHERE deletion_id=$1)", deletion)
		})
	}
}

func checkExpiredBinEntry(t *testing.T, f *binFixture, deletion string) {
	t.Helper()
	for _, entry := range f.catalog().Entries {
		if entry.DeletionID != deletion {
			continue
		}
		for _, capability := range []string{"read", "restore", "device_export"} {
			if entry.Capabilities[capability] != (binCapability{Reason: "expired"}) {
				t.Fatalf("%s capability: %+v", capability, entry.Capabilities[capability])
			}
		}
		f.want(f.access(func(a fileAccess) error {
			_, err := a.binDetail(f.ctx, deletion)
			return err
		}), errBinExpired)
		f.want(f.access(func(a fileAccess) error {
			_, err := a.binChunk(f.ctx, deletion, 0)
			return err
		}), errBinExpired)
		return
	}
	t.Fatalf("missing catalog entry %s", deletion)
}

func TestPostgresBinAncestorRestoreAndEffectiveDeadline(t *testing.T) {
	for _, legacy := range []bool{false, true} {
		name := "project entry"
		if legacy {
			name = "legacy project"
		}
		t.Run(name, func(t *testing.T) {
			f := newBinFixture(t)
			child := f.trash("object", nil, nil)
			project := f.project
			if legacy {
				f.exec("INSERT INTO project_deletions(id,recover_until) VALUES($1,clock_timestamp()+interval '1 hour')", f.project)
			} else {
				project = f.trash("project", nil, nil)
				f.exec("UPDATE project_deletions SET recover_until=clock_timestamp()+interval '1 hour' WHERE id=$1", f.project)
			}
			var deadline time.Time
			f.scan("SELECT recover_until FROM project_deletions WHERE id=$1", []any{f.project}, &deadline)
			f.ok(f.access(func(a fileAccess) error {
				detail, err := a.binDetail(f.ctx, child)
				if err == nil && !detail.RecoverUntil.Equal(deadline) {
					t.Fatalf("detail deadline: %v, expected %v", detail.RecoverUntil, deadline)
				}
				return err
			}))
			f.want(f.run(f.finish("restore", f.head(), child)), errBinNotRetained)
			f.ok(f.run(f.finish("restore", f.head(), child, project)))
			f.assert("SELECT state='restored' FROM bin_entries WHERE deletion_id=$1", child)
			f.assert("SELECT NOT EXISTS(SELECT 1 FROM project_deletions WHERE id=$1)", f.project)
		})
	}
}

func TestPostgresBinForcedDeletionProtectsProjectAndChild(t *testing.T) {
	f := newBinFixture(t)
	child := f.trash("surface", nil, nil)
	operator, session := f.account("operator")
	f.exec("INSERT INTO organisation_members(organisation_id,account_id,role) VALUES($1,$2,'admin')", f.org, operator)
	f.exec("UPDATE bin_entries SET recover_until=clock_timestamp()+interval '40 days' WHERE deletion_id=$1", child)
	f.session = session
	f.ok(f.service.withFileLock(f.ctx, f.session, lifecycleWriteLock, func(a fileAccess) error {
		_, err := a.deleteAccount(f.ctx, f.host, false, true)
		return err
	}))
	var deadline time.Time
	f.scan("SELECT recover_until FROM project_deletions WHERE id=$1 AND forced_account_id=$2", []any{f.project, f.host}, &deadline)
	catalog := f.catalog()
	if len(catalog.Entries) != 2 {
		t.Fatalf("catalog: %+v", catalog)
	}
	for _, e := range catalog.Entries {
		if !e.RecoverUntil.Equal(deadline) || e.Capabilities["restore"] != (binCapability{Reason: "forced_deletion"}) {
			t.Fatalf("forced catalog entry: %+v", e)
		}
	}
	f.ok(f.access(func(a fileAccess) error {
		d, err := a.binDetail(f.ctx, child)
		if err == nil && (!d.RecoverUntil.Equal(deadline) || d.Capabilities["restore"].Reason != "forced_deletion") {
			t.Fatalf("forced child detail: %+v", d)
		}
		return err
	}))
	f.want(f.run(f.finish("restore", f.head(), child)), errBinForcedDeletion)
	f.want(f.run(f.finish("restore", nil, f.project)), errBinForcedDeletion)
	f.want(f.run(f.finish("restore", f.head(), child, f.project)), errBinForcedDeletion)
	f.exec("UPDATE project_deletions SET recover_until=clock_timestamp() WHERE id=$1", f.project)
	f.want(f.access(func(a fileAccess) error {
		_, err := a.binChunk(f.ctx, child, 0)
		return err
	}), errBinExpired)
}

func TestPostgresBinLegacyCatalogReportsCommittedBytes(t *testing.T) {
	f := newBinFixture(t)
	f.photo()
	f.photo()
	f.exec(`INSERT INTO encrypted_files(id,project_id,source_bytes,manifest_bytes,state)
 VALUES($1,$2,1000,17,'staged'),($3,$2,2000,17,'cancelled')`, f.id(), f.project, f.id())
	f.exec("INSERT INTO project_deletions(id,recover_until) VALUES($1,clock_timestamp()+interval '1 day')", f.project)
	entries := f.catalog().Entries
	if len(entries) != 1 || !entries[0].Legacy || !entries[0].CoverageLegacy || len(entries[0].CoverageMissing) == 0 ||
		entries[0].EntityKind != "project" || entries[0].LogicalBytes != 68 || !entries[0].Capabilities["restore"].Allowed {
		t.Fatalf("legacy catalog: %+v", entries)
	}
	f.ok(f.run(f.finish("restore", nil, f.project)))
	f.assert("SELECT NOT EXISTS(SELECT 1 FROM bin_entries)")
	f.assert("SELECT NOT EXISTS(SELECT 1 FROM project_deletions WHERE id=$1)", f.project)
}
