package projects

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/sicza95/cali-restore-pro/server/internal/identity"
	"github.com/sicza95/cali-restore-pro/server/internal/identity/passhash"
	"github.com/sicza95/cali-restore-pro/server/internal/identity/sessiontoken"
	"github.com/sicza95/cali-restore-pro/server/internal/objectstore"
	"github.com/sicza95/cali-restore-pro/server/internal/testdb"
)

type binFixture struct {
	t                           *testing.T
	ctx                         context.Context
	admin                       *pgxpool.Pool
	service                     *Service
	objects                     objectstore.Store
	host, session, org, project string
	hash                        string
	seq                         int
}

func newBinFixture(t *testing.T) *binFixture {
	t.Helper()
	admin, app := testdb.New(t)
	ids, err := identity.New(app)
	if err != nil {
		t.Fatal(err)
	}
	hash, err := passhash.Hash(testdb.Password)
	if err != nil {
		t.Fatal(err)
	}
	f := &binFixture{t: t, ctx: context.Background(), admin: admin, service: New(app, ids),
		objects: objectstore.Store{Root: t.TempDir()}, hash: hash}
	f.host, f.session = f.account("host")
	f.scan("INSERT INTO organisations(name) VALUES('Studio') RETURNING id", nil, &f.org)
	f.exec("INSERT INTO organisation_members(organisation_id,account_id,role) VALUES($1,$2,'admin')", f.org, f.host)
	f.project = f.newProject()
	return f
}

func (f *binFixture) account(name string) (id, session string) {
	f.t.Helper()
	f.scan(`INSERT INTO accounts(email,password_hash,state,server_features,quota_mib)
 VALUES($1,$2,'active',true,10) RETURNING id`, []any{name + "@example.test", f.hash}, &id)
	session = sessiontoken.New()
	f.exec("INSERT INTO sessions(account_id,token_digest) VALUES($1,$2)", id, sessiontoken.Digest(session))
	return
}

func (f *binFixture) newProject() string {
	f.t.Helper()
	project := f.id()
	f.exec(`WITH created AS (INSERT INTO hosted_projects(id,host_id,organisation_id) VALUES($1,$2,$3) RETURNING id,host_id)
 INSERT INTO project_owners(project_id,account_id) SELECT id,host_id FROM created`, project, f.host, f.org)
	return project
}

func (f *binFixture) id() string {
	f.seq++
	return fmt.Sprintf("b0800000-0000-4000-8000-%012x", f.seq)
}

func (f *binFixture) exec(sql string, args ...any) {
	f.t.Helper()
	if _, err := f.admin.Exec(f.ctx, sql, args...); err != nil {
		f.t.Fatal(err)
	}
}

func (f *binFixture) scan(sql string, args []any, dest ...any) {
	f.t.Helper()
	if err := f.admin.QueryRow(f.ctx, sql, args...).Scan(dest...); err != nil {
		f.t.Fatal(err)
	}
}

func (f *binFixture) assert(sql string, args ...any) {
	f.t.Helper()
	var ok bool
	f.scan(sql, args, &ok)
	if !ok {
		f.t.Fatalf("assertion failed: %s (%v)", sql, args)
	}
}

func binFixtureDigest(body []byte) string {
	sum := sha256.Sum256(body)
	return hex.EncodeToString(sum[:])
}

func (f *binFixture) photo() string {
	f.t.Helper()
	id := f.id()
	f.exec(`INSERT INTO encrypted_files(id,project_id,source_bytes,manifest_bytes,state) VALUES($1,$2,1,17,'committed')`, id, f.project)
	for part := range 2 {
		body := bytes.Repeat([]byte{byte(part + 1)}, 17)
		f.ok(f.objects.Put(id, part, body))
		sum := sha256.Sum256(body)
		f.exec("INSERT INTO encrypted_parts(file_id,part,digest) VALUES($1,$2,$3)", id, part, sum[:])
	}
	return id
}

func (f *binFixture) head() *revisionWrite {
	f.t.Helper()
	var epoch string
	var revision int
	f.scan(`SELECT p.sync_epoch::text,coalesce(r.revision,0) FROM hosted_projects p
 LEFT JOIN project_revision_heads r ON r.project_id=p.id WHERE p.id=$1`, []any{f.project}, &epoch, &revision)
	return &revisionWrite{Epoch: epoch, Expected: &revision, ReferencedAssets: []string{}, revisionCiphertext: fixtureSealed()}
}

// commitRevision publishes an ordinary sync revision on top of the current head.
func (f *binFixture) commitRevision(refs ...string) {
	f.t.Helper()
	next := f.head()
	next.SourceRevision = next.Expected
	next.ReferencedAssets = append([]string{}, refs...)
	f.ok(f.access(func(a fileAccess) error {
		_, err := a.projectRevision(f.ctx, f.project, next)
		return err
	}))
}

func fixtureSealed() revisionCiphertext {
	return revisionCiphertext{Salt: bytes.Repeat([]byte{1}, 32), Ciphertext: bytes.Repeat([]byte{2}, 48)}
}

func (f *binFixture) command(intent string) binCommand {
	op := f.id()
	return binCommand{OperationID: op, Digest: binFixtureDigest([]byte(op)), WriterProtocol: binWriterProtocol, Intent: intent}
}

func (f *binFixture) trashCommand(kind string, assets, exclusive []string) binCommand {
	f.t.Helper()
	cmd := f.command("trash")
	deletion := f.id()
	cmd.Trash = &binTrash{DeletionID: deletion, EntityKind: kind, EntityID: f.id(),
		ManifestSchema: 1, ManifestSHA256: binFixtureDigest([]byte(deletion)), ChunkCount: 1,
		Assets: assets, ExclusiveAssets: exclusive, Display: fixtureSealed(), Manifest: fixtureSealed()}
	if kind == "project" {
		cmd.Trash.EntityID = f.project
	} else {
		cmd.Head = f.head()
	}
	if kind == "surface" {
		parent := f.id()
		cmd.Trash.ObjectID = &parent
	}
	return cmd
}

func (f *binFixture) stage(deletion string) error {
	body := []byte("sealed chunk")
	return f.access(func(a fileAccess) error {
		return a.stageBinChunk(f.ctx, f.project, deletion, 0, binFixtureDigest(body), body)
	})
}

func (f *binFixture) trash(kind string, assets, exclusive []string) string {
	f.t.Helper()
	cmd := f.trashCommand(kind, assets, exclusive)
	f.ok(f.stage(cmd.Trash.DeletionID))
	f.ok(f.run(cmd))
	return cmd.Trash.DeletionID
}

func (f *binFixture) finish(intent string, head *revisionWrite, deletions ...string) binCommand {
	cmd := f.command(intent)
	cmd.Head, cmd.DeletionIDs = head, deletions
	cmd.ExpectedVersions = map[string]int64{}
	for _, id := range deletions {
		cmd.ExpectedVersions[id] = 1
	}
	return cmd
}

func (f *binFixture) run(cmd binCommand) error {
	return f.service.withFileLock(f.ctx, f.session, lifecycleWriteLock, func(a fileAccess) error {
		_, err := a.binExecute(f.ctx, f.project, cmd)
		return err
	})
}

func (f *binFixture) access(fn func(fileAccess) error) error {
	return f.service.withFiles(f.ctx, f.session, fn)
}

func (f *binFixture) worker() {
	f.t.Helper()
	f.ok(f.service.PurgeDeleted(f.ctx, f.objects.Root))
}

func (f *binFixture) due(asset string) {
	f.t.Helper()
	f.exec("UPDATE bin_collections SET not_before=clock_timestamp()-interval '1 second' WHERE asset_id=$1", asset)
}

func (f *binFixture) catalog() binCatalog {
	f.t.Helper()
	var catalog binCatalog
	f.ok(f.access(func(a fileAccess) (err error) {
		catalog, err = a.binCatalog(f.ctx, f.org, nil, 100)
		return
	}))
	return catalog
}

func (f *binFixture) request(method, path string, body []byte) *httptest.ResponseRecorder {
	f.t.Helper()
	auth := identity.NewHTTP(f.service.accounts, "http://localhost:8080", false)
	httpService := NewHTTP(auth, f.service)
	httpService.EnableFiles(f.objects.Root)
	mux := http.NewServeMux()
	httpService.Register(mux)
	request := httptest.NewRequest(method, path, bytes.NewReader(body))
	request.Header.Set("Origin", "http://localhost:8080")
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("X-CSRF-Token", sessiontoken.CSRF(f.session))
	cookie := httptest.NewRecorder()
	auth.SetCookie(cookie, f.session)
	request.AddCookie(cookie.Result().Cookies()[0])
	response := httptest.NewRecorder()
	mux.ServeHTTP(response, request)
	return response
}

func (f *binFixture) photoReadable(asset string) {
	f.t.Helper()
	response := f.request(http.MethodGet, "/api/v1/hosted-projects/"+f.project+"/files/"+asset+"/parts/0", nil)
	if response.Code != http.StatusOK || !bytes.Equal(response.Body.Bytes(), bytes.Repeat([]byte{1}, 17)) {
		f.t.Fatalf("photo read: %d %q", response.Code, response.Body)
	}
}

func (f *binFixture) ok(err error) {
	f.t.Helper()
	f.want(err, nil)
}

func (f *binFixture) want(err, expected error) {
	f.t.Helper()
	if !errors.Is(err, expected) {
		f.t.Fatalf("got %v, want %v", err, expected)
	}
}
