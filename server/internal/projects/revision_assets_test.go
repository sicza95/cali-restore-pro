package projects

import (
	"testing"

	"github.com/sicza95/cali-restore-pro/server/internal/identity"
)

func (f *binFixture) writeRevision(next *revisionWrite) error {
	return f.access(func(a fileAccess) error {
		_, err := a.projectRevision(f.ctx, f.project, next)
		return err
	})
}

func TestPostgresRevisionAssetValidation(t *testing.T) {
	f := newBinFixture(t)
	committed, staged, cancelled, expired, foreign := f.photo(), f.photo(), f.photo(), f.photo(), f.photo()
	f.exec("UPDATE encrypted_files SET state='staged',expires_at=clock_timestamp()+interval '1 hour' WHERE id=$1", staged)
	f.exec("UPDATE encrypted_files SET state='cancelled' WHERE id=$1", cancelled)
	f.exec("UPDATE encrypted_files SET state='staged',expires_at=clock_timestamp() WHERE id=$1", expired)
	f.exec("UPDATE encrypted_files SET project_id=$2 WHERE id=$1", foreign, f.newProject())
	for _, refs := range [][]string{{f.id()}, {foreign}, {cancelled}, {expired}, {"invalid"}, {committed, committed}, {committed, foreign}} {
		next := f.head()
		next.ReferencedAssets = refs
		f.want(f.writeRevision(next), identity.ErrInvalid)
		f.assert("SELECT NOT EXISTS(SELECT 1 FROM project_revision_heads WHERE project_id=$1)", f.project)
	}
	f.commitRevision(staged, committed)
	f.assert(`SELECT referenced_assets @> ARRAY[$2,$3]::uuid[] AND cardinality(referenced_assets)=2
 FROM project_revision_heads WHERE project_id=$1`, f.project, committed, staged)
	f.commitRevision()
	f.assert("SELECT referenced_assets='{}'::uuid[] FROM project_revision_heads WHERE project_id=$1", f.project)
	f.commitLegacyRevision()
}

func TestPostgresRevisionReplayBindsAssetDeclaration(t *testing.T) {
	f := newBinFixture(t)
	first, second := f.photo(), f.photo()
	next := f.head()
	next.ReferencedAssets = []string{second, first}
	f.ok(f.writeRevision(next))
	// Set order does not change a declaration; neither replay writes a new head.
	next.ReferencedAssets = []string{first, second}
	f.ok(f.writeRevision(next))
	for _, refs := range [][]string{nil, {}, {first}} {
		next.ReferencedAssets = refs
		f.want(f.writeRevision(next), errRevisionConflict)
	}
	f.assert("SELECT revision=1 AND cardinality(referenced_assets)=2 FROM project_revision_heads WHERE project_id=$1", f.project)
	legacy := f.head()
	f.ok(f.writeRevision(legacy)) // explicit empty set
	legacy.ReferencedAssets = nil
	f.want(f.writeRevision(legacy), errRevisionConflict)
	f.commitLegacyRevision()
}

func TestPostgresBinHeadRejectsForeignAssetDeclaration(t *testing.T) {
	f := newBinFixture(t)
	photo := f.photo()
	f.exec("UPDATE encrypted_files SET project_id=$2 WHERE id=$1", photo, f.newProject())
	cmd := f.trashCommand("object", nil, nil)
	cmd.Head.ReferencedAssets = []string{photo}
	f.ok(f.stage(cmd.Trash.DeletionID))
	f.want(f.run(cmd), identity.ErrInvalid)
	f.assert("SELECT NOT EXISTS(SELECT 1 FROM bin_entries)")
	f.assert("SELECT NOT EXISTS(SELECT 1 FROM project_revision_heads WHERE project_id=$1)", f.project)
}
