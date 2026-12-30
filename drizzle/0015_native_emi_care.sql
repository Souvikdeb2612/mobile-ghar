CREATE TABLE care_register (
  kind text NOT NULL CHECK (kind IN ('cases','pending_details')),
  id text NOT NULL,
  branch text NOT NULL CHECK(branch IN ('Silchar','Irongmara','Review')),
  record jsonb NOT NULL CHECK (record->>'branch' = branch),
  version integer NOT NULL DEFAULT 1 CHECK(version > 0),
  seq bigserial UNIQUE,
  PRIMARY KEY(kind,id)
);
--> statement-breakpoint
CREATE INDEX care_branch ON care_register(branch,kind);
--> statement-breakpoint
CREATE TABLE care_members (
  user_id text PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  branch text NOT NULL CHECK(branch IN ('Silchar','Irongmara')),
  grant_id text NOT NULL
);
--> statement-breakpoint
CREATE TABLE care_import (
  id integer PRIMARY KEY CHECK(id=1),
  owner_id text NOT NULL REFERENCES users(id),
  imported_at timestamptz NOT NULL DEFAULT now(),
  source_at timestamptz NOT NULL,
  snapshot jsonb NOT NULL,
  digest text NOT NULL
);
--> statement-breakpoint
CREATE TABLE care_schedule (
  case_id text NOT NULL,
  due_month text NOT NULL,
  stage text NOT NULL,
  run_on date NOT NULL,
  state text NOT NULL,
  PRIMARY KEY(case_id,due_month,stage)
);
