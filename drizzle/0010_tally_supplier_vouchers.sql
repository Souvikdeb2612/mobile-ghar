CREATE TABLE "tally_supplier_vouchers" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "tally_supplier_vouchers_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"source_id" integer NOT NULL,
	"guid" text NOT NULL,
	"revision" bigint NOT NULL,
	"digest" text NOT NULL,
	"voucher_no" text NOT NULL,
	"supplier_reference" text,
	"voucher_date" date NOT NULL,
	"supplier" text NOT NULL,
	"invoice_paise" integer,
	"items" jsonb NOT NULL,
	"status" text NOT NULL,
	"issue" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "tally_sources" ADD COLUMN "last_purchase_sync_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tally_supplier_vouchers" ADD CONSTRAINT "tally_supplier_vouchers_source_id_tally_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."tally_sources"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "tally_supplier_voucher_unique" ON "tally_supplier_vouchers" USING btree ("source_id","guid");--> statement-breakpoint
CREATE INDEX "tally_supplier_voucher_date_idx" ON "tally_supplier_vouchers" USING btree ("voucher_date");--> statement-breakpoint
CREATE INDEX "tally_supplier_voucher_status_idx" ON "tally_supplier_vouchers" USING btree ("source_id","status");