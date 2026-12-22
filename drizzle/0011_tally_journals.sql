CREATE TABLE "tally_journals" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "tally_journals_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"source_id" integer NOT NULL,
	"guid" text NOT NULL,
	"revision" bigint NOT NULL,
	"digest" text NOT NULL,
	"voucher_no" text NOT NULL,
	"voucher_date" date NOT NULL,
	"narration" text NOT NULL,
	"entries" jsonb NOT NULL,
	"ledgers" text[] NOT NULL,
	"status" text NOT NULL,
	"issue" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tally_receipts" ADD COLUMN "party_ledger" text;--> statement-breakpoint
ALTER TABLE "tally_sources" ADD COLUMN "last_journal_sync_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tally_journals" ADD CONSTRAINT "tally_journals_source_id_tally_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."tally_sources"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "tally_journal_unique" ON "tally_journals" USING btree ("source_id","guid");--> statement-breakpoint
CREATE INDEX "tally_journal_ledgers_idx" ON "tally_journals" USING gin ("ledgers");--> statement-breakpoint
CREATE INDEX "tally_journal_status_idx" ON "tally_journals" USING btree ("source_id","status");--> statement-breakpoint
CREATE INDEX "tally_receipt_party_idx" ON "tally_receipts" USING btree ("source_id",lower("party_ledger"));--> statement-breakpoint
CREATE INDEX "tally_receipt_links_idx" ON "tally_receipts" USING gin ("links" jsonb_path_ops);