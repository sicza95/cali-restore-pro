ALTER TABLE bin_pins ADD COLUMN exclusive boolean NOT NULL DEFAULT false;

-- Head revision a child trash committed. Its exclusive claims were computed
-- against this head only, so collection requires the head to still be here.
ALTER TABLE bin_entries ADD COLUMN committed_revision integer CHECK (committed_revision > 0);

CREATE TABLE bin_collections (
    asset_id uuid PRIMARY KEY,
    project_id uuid NOT NULL REFERENCES hosted_projects(id) ON DELETE CASCADE,
    deletion_id uuid NOT NULL,
    committed_revision integer NOT NULL CHECK (committed_revision > 0),
    queued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    not_before timestamptz NOT NULL,
    attempts integer NOT NULL DEFAULT 0
);
CREATE INDEX bin_collections_due ON bin_collections(not_before);
CREATE INDEX bin_collections_project ON bin_collections(project_id);

GRANT SELECT, INSERT, DELETE ON bin_collections TO calirestore_app;
GRANT UPDATE (not_before, attempts) ON bin_collections TO calirestore_app;
