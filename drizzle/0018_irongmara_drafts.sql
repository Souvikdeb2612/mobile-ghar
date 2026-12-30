CREATE TABLE irongmara_drafts (
  id uuid PRIMARY KEY,
  author text NOT NULL REFERENCES users(id),
  revision integer NOT NULL DEFAULT 1,
  details jsonb NOT NULL,
  saved_at timestamptz NOT NULL DEFAULT now(),
  discarded boolean NOT NULL DEFAULT false
);
--> statement-breakpoint
CREATE UNIQUE INDEX irongmara_active_imei ON irongmara_drafts ((details->>'imei')) WHERE NOT discarded;
