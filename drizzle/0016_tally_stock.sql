CREATE TABLE tally_stock (
  source_id integer PRIMARY KEY REFERENCES tally_sources(id) ON DELETE CASCADE,
  as_of date NOT NULL,
  synced_at timestamptz NOT NULL DEFAULT now(),
  items jsonb NOT NULL CHECK (jsonb_typeof(items)='array')
);
