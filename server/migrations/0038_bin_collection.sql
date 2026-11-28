ALTER TABLE bin_pins ADD COLUMN exclusive boolean NOT NULL DEFAULT false;

CREATE TABLE bin_collections (
    asset_id uuid PRIMARY KEY,
    project_id uuid NOT NULL REFERENCES hosted_projects(id) ON DELETE CASCADE,
    deletion_id uuid NOT NULL,
    queued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    not_before timestamptz NOT NULL,
    attempts integer NOT NULL DEFAULT 0
);
CREATE INDEX bin_collections_due ON bin_collections(not_before);
CREATE INDEX bin_collections_project ON bin_collections(project_id);

GRANT SELECT, INSERT, DELETE ON bin_collections TO calirestore_app;
GRANT UPDATE (not_before, attempts) ON bin_collections TO calirestore_app;
