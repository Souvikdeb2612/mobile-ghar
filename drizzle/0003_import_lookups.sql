ALTER TABLE "brands" ADD COLUMN "aliases" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "lenders" ADD COLUMN "aliases" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
CREATE INDEX "purchases_bill_tail_idx" ON "purchases" USING btree (ltrim(regexp_replace("bill_no", '^.*[/-]', ''), '0'));--> statement-breakpoint
-- Default other names for the default lists (SEED_LENDER_ALIASES and
-- SEED_BRAND_ALIASES), for databases created before this migration. Only
-- entries with no other names yet are filled, a name already used by another
-- entry is left out, and each change is written to the activity log as the
-- system, like the first-start defaults.
WITH d(name, aliases) AS (VALUES
  ('Bajaj Finance', ARRAY['Bajaj Finserv']),
  ('Chola Finance', ARRAY['Chola', 'Chola Mandalam', 'Cholamandalam', 'Cholamandalam Finance']),
  ('HDB Financial Services', ARRAY['HDB', 'HDB Finance']),
  ('TVS Credit', ARRAY['TVS Finance', 'TVS Credit Services'])
), upd AS (
  UPDATE "lenders" AS l
  SET "aliases" = ARRAY(SELECT u.a FROM unnest(d.aliases) WITH ORDINALITY AS u(a, n) WHERE NOT EXISTS (SELECT 1 FROM "lenders" x WHERE lower(x."name") = lower(u.a)) ORDER BY u.n)
  FROM d
  WHERE l."name" = d.name AND l."aliases" = '{}'::text[]
  RETURNING l."id", l."name", l."aliases"
)
INSERT INTO "audit_log" ("actor_id", "action", "entity", "entity_id", "before", "after")
SELECT NULL, 'lender.updated', 'lender', upd."id"::text,
  jsonb_build_object('name', upd."name", 'aliases', '[]'::jsonb),
  jsonb_build_object('name', upd."name", 'aliases', to_jsonb(upd."aliases"))
FROM upd WHERE cardinality(upd."aliases") > 0;--> statement-breakpoint
WITH d(name, aliases) AS (VALUES
  ('Apple', ARRAY['iPhone', 'I Phone', 'iPad']),
  ('Samsung', ARRAY['SM-', 'Galaxy']),
  ('Realme', ARRAY['RM', 'RMX']),
  ('Google Pixel', ARRAY['Pixel']),
  ('Motorola', ARRAY['Moto'])
), upd AS (
  UPDATE "brands" AS b
  SET "aliases" = ARRAY(SELECT u.a FROM unnest(d.aliases) WITH ORDINALITY AS u(a, n) WHERE NOT EXISTS (SELECT 1 FROM "brands" x WHERE upper(x."name") = upper(u.a)) ORDER BY u.n)
  FROM d
  WHERE b."name" = d.name AND b."aliases" = '{}'::text[]
  RETURNING b."id", b."name", b."aliases"
)
INSERT INTO "audit_log" ("actor_id", "action", "entity", "entity_id", "before", "after")
SELECT NULL, 'brand.updated', 'brand', upd."id"::text,
  jsonb_build_object('name', upd."name", 'aliases', '[]'::jsonb),
  jsonb_build_object('name', upd."name", 'aliases', to_jsonb(upd."aliases"))
FROM upd WHERE cardinality(upd."aliases") > 0;
