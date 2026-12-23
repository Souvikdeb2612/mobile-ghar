ALTER TABLE "tally_sources" ADD COLUMN "purchase_start_date" date;--> statement-breakpoint
-- Connected companies read supplier purchases from the start of the financial year (1 April) their sync began in.
UPDATE "tally_sources" SET "purchase_start_date" = make_date(extract(year from "start_date" - interval '3 months')::int, 4, 1);--> statement-breakpoint
ALTER TABLE "tally_sources" ALTER COLUMN "purchase_start_date" SET NOT NULL;
