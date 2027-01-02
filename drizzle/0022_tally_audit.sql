CREATE TABLE tally_audit_runs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), source_id integer NOT NULL REFERENCES tally_sources(id),
 first_day date NOT NULL, last_day date NOT NULL, cursor_day date NOT NULL,
 requested_at timestamptz NOT NULL DEFAULT now(), touched timestamptz, issue text,
 requested_by text NOT NULL REFERENCES users(id), CHECK (first_day<=last_day)
);
--> statement-breakpoint
CREATE UNIQUE INDEX tally_one_open ON tally_audit_runs(source_id) WHERE cursor_day<=last_day;
--> statement-breakpoint
CREATE TABLE tally_audit_rows (
 run_id uuid NOT NULL REFERENCES tally_audit_runs(id),kind text NOT NULL,guid text NOT NULL,day date NOT NULL,
 number text NOT NULL, body jsonb NOT NULL, result text, PRIMARY KEY(run_id,kind,guid)
);
--> statement-breakpoint
CREATE INDEX tally_audit_numbers ON tally_audit_rows(run_id,kind,number);
