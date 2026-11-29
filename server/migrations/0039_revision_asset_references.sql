-- NULL means the client did not declare references. Do not infer an empty set
-- from older heads: the server cannot inspect their encrypted content.
ALTER TABLE project_revision_heads ADD COLUMN referenced_assets uuid[];
