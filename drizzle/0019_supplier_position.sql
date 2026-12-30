CREATE TABLE tally_supplier_position (
 source_id integer PRIMARY KEY REFERENCES tally_sources(id) ON DELETE CASCADE,
 as_of date NOT NULL,
 balances jsonb NOT NULL,
 synced_at timestamptz NOT NULL DEFAULT now()
);
