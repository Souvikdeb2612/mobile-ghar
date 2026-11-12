ALTER TABLE "emi_plans" DROP CONSTRAINT "emi_plans_paid_range";--> statement-breakpoint
ALTER TABLE "emi_plans" ADD COLUMN "advance_emis" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "import_jobs" ADD COLUMN "sheet_name" text;--> statement-breakpoint
ALTER TABLE "emi_plans" ADD CONSTRAINT "emi_plans_advance_range" CHECK ("emi_plans"."advance_emis" >= 0 and "emi_plans"."advance_emis" < "emi_plans"."tenure_months");--> statement-breakpoint
ALTER TABLE "emi_plans" ADD CONSTRAINT "emi_plans_paid_range" CHECK ("emi_plans"."paid_amount_paise" >= 0 and "emi_plans"."paid_amount_paise"::bigint >= "emi_plans"."emi_amount_paise"::bigint * "emi_plans"."advance_emis" and "emi_plans"."paid_amount_paise"::bigint <= "emi_plans"."emi_amount_paise"::bigint * "emi_plans"."tenure_months");