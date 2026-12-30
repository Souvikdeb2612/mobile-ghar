CREATE TABLE tally_stock_health (
 source_id integer PRIMARY KEY REFERENCES tally_sources(id) ON DELETE CASCADE,
 issue text NOT NULL,
 checked_at timestamptz NOT NULL DEFAULT now()
);
