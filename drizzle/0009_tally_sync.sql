CREATE TABLE "tally_receipts" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "tally_receipts_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"source_id" integer NOT NULL,
	"guid" text NOT NULL,
	"revision" bigint NOT NULL,
	"digest" text NOT NULL,
	"bill_no" text NOT NULL,
	"sale_date" date NOT NULL,
	"status" text NOT NULL,
	"issue" text,
	"links" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tally_sources" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "tally_sources_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"company" text NOT NULL,
	"start_date" date NOT NULL,
	"token_hash" text,
	"last_sync_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tally_sources_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "tally_receipts" ADD CONSTRAINT "tally_receipts_source_id_tally_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."tally_sources"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "tally_receipt_unique" ON "tally_receipts" USING btree ("source_id","guid");--> statement-breakpoint
CREATE INDEX "tally_review_idx" ON "tally_receipts" USING btree ("source_id","status","updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "tally_company_unique" ON "tally_sources" USING btree (lower("company"));