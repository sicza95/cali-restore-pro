package projects

import (
	"fmt"
	"testing"
	"time"
)

func TestPostgresBinCatalogScaleUnderMutation(t *testing.T) {
	f := newBinFixture(t)
	const entries, pageSize = 10000, 73
	entryID := func(index int) string {
		return fmt.Sprintf("b0850000-0000-4000-8000-%012x", index)
	}
	f.exec(`INSERT INTO bin_entries(deletion_id,project_id,entity_kind,entity_id,deleted_at,
 recover_until,manifest_schema,manifest_sha256,source_revision,operation_id,logical_bytes,
 chunk_count,display_salt,display_ciphertext,manifest_salt,manifest_ciphertext)
 SELECT id,$1,'object',id,statement_timestamp()-interval '1 day' + (i/100)*interval '1 second',
 statement_timestamp()+interval '29 days',1,repeat('0',64),1,id,0,1,
 decode(repeat('01',32),'hex'),decode(repeat('02',48),'hex'),
 decode(repeat('01',32),'hex'),decode(repeat('02',48),'hex')
 FROM generate_series(1,$2::integer) AS g(i)
 CROSS JOIN LATERAL (SELECT ('b0850000-0000-4000-8000-'||lpad(to_hex(i),12,'0'))::uuid AS id) AS ids`,
		f.project, entries)

	retained := make(map[string]bool, entries)
	for i := 1; i <= entries; i++ {
		retained[entryID(i)] = true
	}
	seen := make(map[string]bool, entries)
	var before *binCursor
	var watermark time.Time
	var latency time.Duration
	pages := 0
	for {
		start := time.Now()
		var page binCatalog
		f.ok(f.access(func(a fileAccess) (err error) {
			page, err = a.binCatalog(f.ctx, f.org, before, pageSize)
			return
		}))
		latency += time.Since(start)
		pages++
		if pages == 1 {
			watermark = page.AsOf
		}
		for _, row := range page.Entries {
			if seen[row.DeletionID] {
				t.Fatalf("duplicate deletion %s on page %d", row.DeletionID, pages)
			}
			if !retained[row.DeletionID] || row.DeletedAt.After(watermark) {
				t.Fatalf("unexpected deletion %s on page %d", row.DeletionID, pages)
			}
			seen[row.DeletionID] = true
		}
		if page.Next == nil {
			break
		}
		var ok bool
		before, ok = decodeBinCursor(*page.Next)
		if !ok || pages > entries/pageSize+1 {
			t.Fatalf("invalid cursor or excess pages: %q on page %d", *page.Next, pages)
		}
		if pages <= 2 {
			f.trash("object", nil, nil)
			restore, purge := entryID(2*pages-1), entryID(2*pages)
			f.ok(f.run(f.finish("restore", f.head(), restore)))
			f.ok(f.run(f.finish("purge", nil, purge)))
			delete(retained, restore)
			delete(retained, purge)
		}
	}
	for id := range retained {
		if !seen[id] {
			t.Fatalf("skipped retained deletion %s", id)
		}
	}
	if len(seen) != entries-4 || len(seen) != len(retained) {
		t.Fatalf("saw %d entries, want %d", len(seen), entries-4)
	}
	t.Logf("synthetic catalog: %d initial entries, %d retained entries read, %d pages at limit %d, total paging latency %s",
		entries, len(seen), pages, pageSize, latency)
}
