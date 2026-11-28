-- A project purge removes its owners. The issuer can still recover that operation's receipt.
ALTER TABLE bin_receipts ADD COLUMN purge_issuer uuid REFERENCES accounts(id) ON DELETE SET NULL;

CREATE INDEX bin_receipts_purge_issuer ON bin_receipts(purge_issuer) WHERE purge_issuer IS NOT NULL;
