package projects

import (
	"encoding/json"
	"net/http"
	"reflect"
	"testing"

	"github.com/jackc/pgx/v5"
)

func splitFixture(f *binFixture, ancestor, kind string, object *string, assets ...string) binSplit {
	t := f.trashCommand(kind, assets, nil).Trash
	if object != nil {
		t.ObjectID = object
	}
	return binSplit{binTrash: *t, AncestorDeletionID: ancestor}
}

func splitCommandHTTP(f *binFixture, command binCommand) binOutcome {
	f.t.Helper()
	body, err := json.Marshal(command)
	f.ok(err)
	path := "/api/v1/hosted-projects/" + f.project + "/bin/operations"
	response := f.request(http.MethodPost, path, body)
	if response.Code != http.StatusOK {
		f.t.Fatalf("split operation returned %d: %s", response.Code, response.Body)
	}
	var outcome binOutcome
	f.ok(json.Unmarshal(response.Body.Bytes(), &outcome))
	return outcome
}

func TestBinRestoreSplitsObjectTransfersPinsAndReplays(t *testing.T) {
	f := newBinFixture(t)
	exclusive, shared := f.photo(), f.photo()
	child := f.trash("surface", nil, nil)
	parent := f.trashCommand("object", []string{exclusive, shared}, []string{exclusive})
	f.ok(f.stage(parent.Trash.DeletionID))
	f.ok(f.run(parent))
	split := splitFixture(f, parent.Trash.DeletionID, "surface", &parent.Trash.EntityID, exclusive, shared)
	f.ok(f.stage(split.DeletionID))
	command := f.finish("restore", f.head(), parent.Trash.DeletionID, child)
	command.Splits = []binSplit{split}
	outcome := splitCommandHTTP(f, command)
	if outcome.Versions[split.DeletionID] != 1 || len(outcome.RecoverUntil) != 1 || outcome.Head == nil {
		t.Fatalf("split outcome: %+v", outcome)
	}
	f.assert(`SELECT e.state='retained' AND e.version=1 AND e.deleted_at=p.deleted_at
 AND e.deleted_by=p.deleted_by AND e.recover_until=p.recover_until AND e.recover_until=$3
 AND e.committed_revision=$4 AND e.operation_id=$5
 FROM bin_entries e, bin_entries p WHERE e.deletion_id=$1 AND p.deletion_id=$2`,
		split.DeletionID, parent.Trash.DeletionID, outcome.RecoverUntil[split.DeletionID], outcome.Head.Revision, command.OperationID)
	f.assert(`SELECT count(*)=2 AND bool_and(exclusive=(asset_id=$2)) FROM bin_pins WHERE deletion_id=$1`, split.DeletionID, exclusive)
	f.assert(`SELECT NOT EXISTS(SELECT 1 FROM bin_pins WHERE deletion_id=$1)
 AND NOT EXISTS(SELECT 1 FROM bin_collections WHERE project_id=$2)
 AND NOT EXISTS(SELECT 1 FROM bin_chunks WHERE deletion_id=$1)
 AND EXISTS(SELECT 1 FROM bin_chunks WHERE deletion_id=$3 AND committed)`, parent.Trash.DeletionID, f.project, split.DeletionID)
	f.photoReadable(exclusive)
	f.photoReadable(shared)
	if replayed := splitCommandHTTP(f, command); !reflect.DeepEqual(replayed, outcome) {
		t.Fatalf("replayed outcome %+v, expected %+v", replayed, outcome)
	}
	command.Digest = binFixtureDigest([]byte("a different command"))
	f.want(f.run(command), errBinDigestMismatch)
	catalog := f.catalog()
	if len(catalog.Entries) != 1 || catalog.Entries[0].DeletionID != split.DeletionID {
		t.Fatalf("split catalog: %+v", catalog)
	}
	f.ok(f.run(f.finish("restore", f.head(), split.DeletionID)))
	f.assert(`SELECT state='restored' AND version=2 FROM bin_entries WHERE deletion_id=$1`, split.DeletionID)
	f.assert(`SELECT NOT EXISTS(SELECT 1 FROM bin_pins WHERE deletion_id=$1)`, split.DeletionID)
}

func TestBinRestoreSplitsProjectUsesEffectiveDeadlineAndCascades(t *testing.T) {
	f := newBinFixture(t)
	photo := f.photo()
	child := f.trash("surface", nil, nil)
	parent := f.trash("project", []string{photo}, nil)
	f.exec(`UPDATE project_deletions SET recover_until=clock_timestamp()+interval '1 day' WHERE id=$1`, f.project)
	sibling := splitFixture(f, parent, "surface", nil)
	object := splitFixture(f, parent, "object", nil, photo)
	f.ok(f.stage(sibling.DeletionID))
	f.ok(f.stage(object.DeletionID))
	command := f.finish("restore", f.head(), parent, child)
	command.Splits = []binSplit{sibling, object}
	// A forced deletion still blocks restore, even if all split payloads are ready.
	f.exec(`UPDATE project_deletions SET forced_account_id=$2 WHERE id=$1`, f.project, f.host)
	f.want(f.run(command), errBinForcedDeletion)
	f.exec(`UPDATE project_deletions SET forced_account_id=NULL WHERE id=$1`, f.project)
	var effective string
	f.scan(`SELECT recover_until::text FROM project_deletions WHERE id=$1`, []any{f.project}, &effective)
	outcome := splitCommandHTTP(f, command)
	for _, split := range command.Splits {
		if outcome.Versions[split.DeletionID] != 1 {
			t.Fatalf("split versions: %v", outcome.Versions)
		}
		f.assert(`SELECT e.recover_until=$3::text::timestamptz AND e.recover_until<p.recover_until
 AND e.deleted_at=p.deleted_at AND e.deleted_by=p.deleted_by
 FROM bin_entries e, bin_entries p WHERE e.deletion_id=$1 AND p.deletion_id=$2`, split.DeletionID, parent, effective)
	}
	f.assert(`SELECT NOT EXISTS(SELECT 1 FROM project_deletions WHERE id=$1)`, f.project)
	f.assert(`SELECT NOT exclusive FROM bin_pins WHERE deletion_id=$1 AND asset_id=$2`, object.DeletionID, photo)
	whole := f.trash("project", nil, nil)
	purged := splitCommandHTTP(f, f.finish("purge", nil, whole))
	if len(purged.Cascaded) != 2 || purged.Versions[sibling.DeletionID] != 2 || purged.Versions[object.DeletionID] != 2 {
		t.Fatalf("project purge: %+v", purged)
	}
	for _, split := range command.Splits {
		f.assert(`SELECT state='purged' AND purge_reason='project_purged' FROM bin_entries WHERE deletion_id=$1`, split.DeletionID)
	}
}

func TestInvalidBinRestoreSplitsRollBackEverything(t *testing.T) {
	f := newBinFixture(t)
	photo := f.photo()
	child := f.trash("surface", nil, nil)
	parent := f.trashCommand("object", []string{photo}, []string{photo})
	f.ok(f.stage(parent.Trash.DeletionID))
	f.ok(f.run(parent))
	ancestor := parent.Trash.DeletionID
	good := splitFixture(f, ancestor, "surface", &parent.Trash.EntityID, photo)
	f.ok(f.stage(good.DeletionID))
	bad := splitFixture(f, ancestor, "surface", &parent.Trash.EntityID)
	fence := f.id()
	f.exec(`INSERT INTO bin_fences(project_id,entity_id,deletion_id,state,version,digest)
 VALUES($1,$2,$3,'restored',2,repeat('0',64))`, f.project, bad.EntityID, fence)
	head := *f.head().Expected
	for _, test := range []struct {
		name string
		make func(binSplit) binSplit
		err  error
	}{
		{"missing chunks", func(b binSplit) binSplit { return b }, errBinIncomplete},
		{"unrestored parent", func(b binSplit) binSplit { b.AncestorDeletionID = f.id(); return b }, errBinIncomplete},
		{"wrong object", func(b binSplit) binSplit { id := f.id(); b.ObjectID = &id; return b }, errBinIncomplete},
		{"surface parent", func(b binSplit) binSplit { b.AncestorDeletionID = child; return b }, errBinIncomplete},
		{"object from object", func(b binSplit) binSplit { b.EntityKind = "object"; b.ObjectID = nil; return b }, errBinIncomplete},
		{"existing row", func(b binSplit) binSplit { b.DeletionID = child; return b }, errBinNotRetained},
		{"existing fence", func(b binSplit) binSplit { b.DeletionID = fence; return b }, errBinNotRetained},
		{"unpinned asset", func(b binSplit) binSplit {
			f.ok(f.stage(b.DeletionID))
			b.Assets = []string{f.photo()}
			return b
		}, errBinIncomplete},
	} {
		t.Run(test.name, func(t *testing.T) {
			cmd := f.finish("restore", f.head(), ancestor, child)
			cmd.Splits = []binSplit{good, test.make(bad)}
			f.want(f.run(cmd), test.err)
			f.assert(`SELECT count(*)=2 AND bool_and(state='retained' AND version=1)
 FROM bin_entries WHERE project_id=$1`, f.project)
			f.assert(`SELECT NOT EXISTS(SELECT 1 FROM bin_receipts WHERE operation_id=$1)
 AND NOT EXISTS(SELECT 1 FROM bin_fences WHERE deletion_id IN ($2,$3,$4))
 AND EXISTS(SELECT 1 FROM bin_chunks WHERE deletion_id=$4 AND NOT committed)
 AND EXISTS(SELECT 1 FROM bin_pins WHERE deletion_id=$2 AND asset_id=$5 AND exclusive)
 AND NOT EXISTS(SELECT 1 FROM bin_collections WHERE project_id=$6)`, cmd.OperationID, ancestor, child, good.DeletionID, photo, f.project)
			f.assert(`SELECT revision=$2 FROM project_revision_heads WHERE project_id=$1`, f.project, head)
		})
	}
}

func TestBinRestoreWholeProjectWithoutSplits(t *testing.T) {
	f := newBinFixture(t)
	child := f.trash("surface", nil, nil)
	whole := f.trash("project", nil, nil)
	head := *f.head().Expected
	outcome := splitCommandHTTP(f, f.finish("restore", nil, whole))
	if outcome.Head != nil || len(outcome.Versions) != 1 || outcome.Versions[whole] != 2 || len(outcome.RecoverUntil) != 0 {
		t.Fatalf("whole restore: %+v", outcome)
	}
	f.assert(`SELECT revision=$2 FROM project_revision_heads WHERE project_id=$1`, f.project, head)
	f.assert(`SELECT state='retained' FROM bin_entries WHERE deletion_id=$1`, child)
	f.ok(f.access(func(a fileAccess) error {
		_, err := a.lockLegacyProject(f.ctx, f.project)
		f.want(err, pgx.ErrNoRows)
		return nil
	}))
}

func TestBinRestoreRejectsSplittingLegacyProject(t *testing.T) {
	f := newBinFixture(t)
	child := f.trash("surface", nil, nil)
	f.exec(`INSERT INTO project_deletions(id,deleted_at,recover_until)
 VALUES($1,clock_timestamp(),clock_timestamp()+interval '1 day')`, f.project)
	split := splitFixture(f, f.project, "object", nil)
	f.ok(f.stage(split.DeletionID))
	restore := f.finish("restore", f.head(), f.project, child)
	restore.Splits = []binSplit{split}
	f.want(f.run(restore), errBinIncomplete)
	f.assert(`SELECT EXISTS(SELECT 1 FROM project_deletions WHERE id=$1)
 AND NOT EXISTS(SELECT 1 FROM bin_fences WHERE project_id=$1)
 AND NOT EXISTS(SELECT 1 FROM bin_receipts WHERE operation_id=$2)`, f.project, restore.OperationID)
}
