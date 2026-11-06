CREATE TYPE "public"."campaign_status" AS ENUM('draft', 'queued', 'sending', 'done', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."emi_status" AS ENUM('active', 'closed');--> statement-breakpoint
CREATE TYPE "public"."template_header_type" AS ENUM('none', 'image', 'video');--> statement-breakpoint
CREATE TYPE "public"."import_kind" AS ENUM('customers', 'emi_payments');--> statement-breakpoint
CREATE TYPE "public"."import_status" AS ENUM('uploaded', 'checked', 'importing', 'done', 'failed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."message_language" AS ENUM('en', 'hi', 'bn', 'as');--> statement-breakpoint
CREATE TYPE "public"."message_status" AS ENUM('queued', 'sent', 'delivered', 'read', 'failed', 'skipped');--> statement-breakpoint
CREATE TYPE "public"."payment_type" AS ENUM('cash', 'finance');--> statement-breakpoint
CREATE TYPE "public"."record_source" AS ENUM('manual', 'import');--> statement-breakpoint
CREATE TYPE "public"."reminder_kind" AS ENUM('first', 'second', 'manual');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('admin', 'staff');--> statement-breakpoint
CREATE TYPE "public"."send_mode" AS ENUM('dry_run', 'allowlist', 'live');--> statement-breakpoint
CREATE TYPE "public"."template_category" AS ENUM('utility', 'marketing');--> statement-breakpoint
CREATE TYPE "public"."template_purpose" AS ENUM('emi_reminder', 'offer');--> statement-breakpoint
CREATE TYPE "public"."voucher_status" AS ENUM('active', 'redeemed', 'expired', 'cancelled');--> statement-breakpoint
CREATE TABLE "accounts" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" text NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp with time zone,
	"refresh_token_expires_at" timestamp with time zone,
	"scope" text,
	"password" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "audit_log_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"actor_id" text,
	"action" text NOT NULL,
	"entity" text NOT NULL,
	"entity_id" text NOT NULL,
	"customer_id" integer,
	"before" jsonb,
	"after" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "brands" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "brands_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "brands_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "campaigns" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "campaigns_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"name" text NOT NULL,
	"template_name" text NOT NULL,
	"filters" jsonb NOT NULL,
	"params" jsonb NOT NULL,
	"recipient_count" integer NOT NULL,
	"excluded_counts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"est_cost_paise" integer NOT NULL,
	"status" "campaign_status" DEFAULT 'queued' NOT NULL,
	"created_by" text NOT NULL,
	"sent_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"cancelled_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "customers" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "customers_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"name" text NOT NULL,
	"mobile" text NOT NULL,
	"alt_mobile" text,
	"address" text,
	"dob" date,
	"vip_card_no" text,
	"language" "message_language" DEFAULT 'en' NOT NULL,
	"offers_opt_in" boolean DEFAULT false NOT NULL,
	"offers_opt_in_at" timestamp with time zone,
	"offers_opt_in_source" text,
	"opted_out_at" timestamp with time zone,
	"opt_out_reason" text,
	"notes" text,
	"source" "record_source" DEFAULT 'manual' NOT NULL,
	"import_id" integer,
	"created_by" text,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customers_mobile_unique" UNIQUE("mobile"),
	CONSTRAINT "customers_vip_card_no_unique" UNIQUE("vip_card_no"),
	CONSTRAINT "customers_mobile_e164" CHECK ("customers"."mobile" ~ '^\+91[6-9][0-9]{9}$'),
	CONSTRAINT "customers_alt_mobile_e164" CHECK ("customers"."alt_mobile" is null or "customers"."alt_mobile" ~ '^\+91[6-9][0-9]{9}$')
);
--> statement-breakpoint
CREATE TABLE "emi_plans" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "emi_plans_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"purchase_id" integer NOT NULL,
	"lender_id" integer NOT NULL,
	"agreement_no" text,
	"down_payment_paise" integer,
	"emi_amount_paise" integer NOT NULL,
	"tenure_months" smallint NOT NULL,
	"first_due_date" date NOT NULL,
	"paid_amount_paise" integer DEFAULT 0 NOT NULL,
	"paid_updated_at" timestamp with time zone,
	"paid_updated_by" text,
	"next_due_date" date,
	"status" "emi_status" DEFAULT 'active' NOT NULL,
	"closed_at" timestamp with time zone,
	"closed_by" text,
	"close_reason" text,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "emi_plans_purchase_id_unique" UNIQUE("purchase_id"),
	CONSTRAINT "emi_plans_emi_positive" CHECK ("emi_plans"."emi_amount_paise" > 0),
	CONSTRAINT "emi_plans_tenure_range" CHECK ("emi_plans"."tenure_months" between 1 and 120),
	CONSTRAINT "emi_plans_down_payment_nonnegative" CHECK ("emi_plans"."down_payment_paise" is null or "emi_plans"."down_payment_paise" >= 0),
	CONSTRAINT "emi_plans_paid_range" CHECK ("emi_plans"."paid_amount_paise" >= 0 and "emi_plans"."paid_amount_paise"::bigint <= "emi_plans"."emi_amount_paise"::bigint * "emi_plans"."tenure_months")
);
--> statement-breakpoint
CREATE TABLE "emi_reminders" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "emi_reminders_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"emi_plan_id" integer NOT NULL,
	"instalment_no" smallint NOT NULL,
	"due_date" date NOT NULL,
	"kind" "reminder_kind" NOT NULL,
	"message_id" integer,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "import_jobs" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "import_jobs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"kind" "import_kind" NOT NULL,
	"file_name" text NOT NULL,
	"file_size" integer NOT NULL,
	"file_data" "bytea",
	"headers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"row_count" integer DEFAULT 0 NOT NULL,
	"mapping" jsonb,
	"status" "import_status" DEFAULT 'uploaded' NOT NULL,
	"counts" jsonb,
	"report" jsonb,
	"error_message" text,
	"created_by" text NOT NULL,
	"checked_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "inbound_events" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "inbound_events_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"wamid" text NOT NULL,
	"customer_id" integer,
	"from_mobile" text NOT NULL,
	"received_at" timestamp with time zone NOT NULL,
	"is_opt_out" boolean DEFAULT false NOT NULL,
	"is_opt_in" boolean DEFAULT false NOT NULL,
	"keyword" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inbound_events_wamid_unique" UNIQUE("wamid")
);
--> statement-breakpoint
CREATE TABLE "lenders" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "lenders_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lenders_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "login_attempts" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "login_attempts_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"username" text NOT NULL,
	"ip" text,
	"success" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "message_templates" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "message_templates_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"name" text NOT NULL,
	"language" "message_language" NOT NULL,
	"meta_name" text NOT NULL,
	"meta_language_code" text NOT NULL,
	"category" "template_category" NOT NULL,
	"purpose" "template_purpose" NOT NULL,
	"body" text NOT NULL,
	"variables" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"header_type" "template_header_type" DEFAULT 'none' NOT NULL,
	"button_text" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "message_templates_category_purpose" CHECK (("message_templates"."category" = 'utility' and "message_templates"."purpose" = 'emi_reminder') or ("message_templates"."category" = 'marketing' and "message_templates"."purpose" = 'offer'))
);
--> statement-breakpoint
CREATE TABLE "messages" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "messages_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"customer_id" integer NOT NULL,
	"template_id" integer NOT NULL,
	"campaign_id" integer,
	"emi_plan_id" integer,
	"category" "template_category" NOT NULL,
	"to_mobile" text NOT NULL,
	"language" "message_language" NOT NULL,
	"params" jsonb NOT NULL,
	"wamid" text,
	"status" "message_status" DEFAULT 'queued' NOT NULL,
	"error_code" text,
	"error_title" text,
	"est_cost_paise" integer DEFAULT 0 NOT NULL,
	"send_mode" "send_mode",
	"attempts" smallint DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"created_by" text,
	"sent_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"read_at" timestamp with time zone,
	"failed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "messages_wamid_unique" UNIQUE("wamid")
);
--> statement-breakpoint
CREATE TABLE "purchase_imeis" (
	"imei" text PRIMARY KEY NOT NULL,
	"purchase_id" integer NOT NULL,
	"slot" smallint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "purchases" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "purchases_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"customer_id" integer NOT NULL,
	"bill_no" text NOT NULL,
	"purchase_date" date NOT NULL,
	"brand_id" integer,
	"model" text,
	"variant" text,
	"colour" text,
	"is_phone" boolean DEFAULT true NOT NULL,
	"imei1" text,
	"imei2" text,
	"amount_paise" integer NOT NULL,
	"payment_type" "payment_type" NOT NULL,
	"lender_id" integer,
	"source" "record_source" DEFAULT 'manual' NOT NULL,
	"import_id" integer,
	"created_by" text,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "purchases_imei1_unique" UNIQUE("imei1"),
	CONSTRAINT "purchases_imei2_unique" UNIQUE("imei2"),
	CONSTRAINT "purchases_imei1_format" CHECK ("purchases"."imei1" is null or "purchases"."imei1" ~ '^[0-9]{15}$'),
	CONSTRAINT "purchases_imei2_format" CHECK ("purchases"."imei2" is null or "purchases"."imei2" ~ '^[0-9]{15}$'),
	CONSTRAINT "purchases_imeis_differ" CHECK ("purchases"."imei2" is null or "purchases"."imei2" <> "purchases"."imei1"),
	CONSTRAINT "purchases_imei2_needs_imei1" CHECK ("purchases"."imei2" is null or "purchases"."imei1" is not null),
	CONSTRAINT "purchases_phone_needs_imei" CHECK (not "purchases"."is_phone" or "purchases"."imei1" is not null),
	CONSTRAINT "purchases_finance_needs_lender" CHECK ("purchases"."payment_type" <> 'finance' or "purchases"."lender_id" is not null),
	CONSTRAINT "purchases_amount_nonnegative" CHECK ("purchases"."amount_paise" >= 0)
);
--> statement-breakpoint
CREATE TABLE "reward_slabs" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "reward_slabs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"min_paise" integer NOT NULL,
	"max_paise" integer,
	"reward_paise" integer NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reward_slabs_min_nonnegative" CHECK ("reward_slabs"."min_paise" >= 0),
	CONSTRAINT "reward_slabs_range" CHECK ("reward_slabs"."max_paise" is null or "reward_slabs"."max_paise" >= "reward_slabs"."min_paise"),
	CONSTRAINT "reward_slabs_reward_positive" CHECK ("reward_slabs"."reward_paise" > 0)
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"token" text NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sessions_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"username" text NOT NULL,
	"display_username" text,
	"role" "user_role" DEFAULT 'staff' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email"),
	CONSTRAINT "users_username_unique" UNIQUE("username")
);
--> statement-breakpoint
CREATE TABLE "verifications" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vouchers" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "vouchers_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"customer_id" integer NOT NULL,
	"issue_purchase_id" integer NOT NULL,
	"issue_bill_no" text NOT NULL,
	"card_no" text NOT NULL,
	"amount_paise" integer NOT NULL,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_on" date NOT NULL,
	"status" "voucher_status" DEFAULT 'active' NOT NULL,
	"redeemed_purchase_id" integer,
	"redeemed_at" timestamp with time zone,
	"expired_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"cancelled_reason" text,
	"cancelled_by" text,
	"issued_by" text,
	"redeemed_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vouchers_not_redeemed_on_issue_bill" CHECK ("vouchers"."redeemed_purchase_id" is null or "vouchers"."redeemed_purchase_id" <> "vouchers"."issue_purchase_id"),
	CONSTRAINT "vouchers_redeemed_has_purchase" CHECK ("vouchers"."status" <> 'redeemed' or "vouchers"."redeemed_purchase_id" is not null),
	CONSTRAINT "vouchers_amount_positive" CHECK ("vouchers"."amount_paise" > 0)
);
--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_import_id_import_jobs_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."import_jobs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "emi_plans" ADD CONSTRAINT "emi_plans_purchase_id_purchases_id_fk" FOREIGN KEY ("purchase_id") REFERENCES "public"."purchases"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "emi_plans" ADD CONSTRAINT "emi_plans_lender_id_lenders_id_fk" FOREIGN KEY ("lender_id") REFERENCES "public"."lenders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "emi_plans" ADD CONSTRAINT "emi_plans_paid_updated_by_users_id_fk" FOREIGN KEY ("paid_updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "emi_plans" ADD CONSTRAINT "emi_plans_closed_by_users_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "emi_reminders" ADD CONSTRAINT "emi_reminders_emi_plan_id_emi_plans_id_fk" FOREIGN KEY ("emi_plan_id") REFERENCES "public"."emi_plans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "emi_reminders" ADD CONSTRAINT "emi_reminders_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "emi_reminders" ADD CONSTRAINT "emi_reminders_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_jobs" ADD CONSTRAINT "import_jobs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbound_events" ADD CONSTRAINT "inbound_events_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_template_id_message_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."message_templates"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_campaign_id_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaigns"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_emi_plan_id_emi_plans_id_fk" FOREIGN KEY ("emi_plan_id") REFERENCES "public"."emi_plans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchase_imeis" ADD CONSTRAINT "purchase_imeis_purchase_id_purchases_id_fk" FOREIGN KEY ("purchase_id") REFERENCES "public"."purchases"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchases" ADD CONSTRAINT "purchases_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchases" ADD CONSTRAINT "purchases_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchases" ADD CONSTRAINT "purchases_lender_id_lenders_id_fk" FOREIGN KEY ("lender_id") REFERENCES "public"."lenders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchases" ADD CONSTRAINT "purchases_import_id_import_jobs_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."import_jobs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purchases" ADD CONSTRAINT "purchases_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vouchers" ADD CONSTRAINT "vouchers_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vouchers" ADD CONSTRAINT "vouchers_issue_purchase_id_purchases_id_fk" FOREIGN KEY ("issue_purchase_id") REFERENCES "public"."purchases"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vouchers" ADD CONSTRAINT "vouchers_redeemed_purchase_id_purchases_id_fk" FOREIGN KEY ("redeemed_purchase_id") REFERENCES "public"."purchases"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vouchers" ADD CONSTRAINT "vouchers_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vouchers" ADD CONSTRAINT "vouchers_issued_by_users_id_fk" FOREIGN KEY ("issued_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vouchers" ADD CONSTRAINT "vouchers_redeemed_by_users_id_fk" FOREIGN KEY ("redeemed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "accounts_user_idx" ON "accounts" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "audit_log_created_idx" ON "audit_log" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "audit_log_entity_idx" ON "audit_log" USING btree ("entity","entity_id");--> statement-breakpoint
CREATE INDEX "audit_log_customer_idx" ON "audit_log" USING btree ("customer_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_log_actor_idx" ON "audit_log" USING btree ("actor_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_log_action_idx" ON "audit_log" USING btree ("action","created_at");--> statement-breakpoint
CREATE INDEX "campaigns_created_idx" ON "campaigns" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "customers_name_trgm_idx" ON "customers" USING gin ("name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "customers_alt_mobile_idx" ON "customers" USING btree ("alt_mobile");--> statement-breakpoint
CREATE INDEX "customers_created_idx" ON "customers" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "emi_plans_next_due_active_idx" ON "emi_plans" USING btree ("next_due_date") WHERE "emi_plans"."status" = 'active' and "emi_plans"."archived_at" is null;--> statement-breakpoint
CREATE INDEX "emi_plans_agreement_idx" ON "emi_plans" USING btree ("agreement_no");--> statement-breakpoint
CREATE INDEX "emi_plans_lender_idx" ON "emi_plans" USING btree ("lender_id");--> statement-breakpoint
CREATE UNIQUE INDEX "emi_reminders_auto_unique" ON "emi_reminders" USING btree ("emi_plan_id","instalment_no","kind") WHERE "emi_reminders"."kind" <> 'manual';--> statement-breakpoint
CREATE INDEX "emi_reminders_plan_idx" ON "emi_reminders" USING btree ("emi_plan_id");--> statement-breakpoint
CREATE INDEX "import_jobs_created_idx" ON "import_jobs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "inbound_events_customer_idx" ON "inbound_events" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "login_attempts_username_idx" ON "login_attempts" USING btree ("username","created_at");--> statement-breakpoint
CREATE INDEX "login_attempts_ip_idx" ON "login_attempts" USING btree ("ip","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "message_templates_name_language_unique" ON "message_templates" USING btree ("name","language");--> statement-breakpoint
CREATE UNIQUE INDEX "message_templates_meta_unique" ON "message_templates" USING btree ("meta_name","meta_language_code");--> statement-breakpoint
CREATE INDEX "messages_queue_idx" ON "messages" USING btree ("category","created_at") WHERE "messages"."status" = 'queued';--> statement-breakpoint
CREATE INDEX "messages_customer_idx" ON "messages" USING btree ("customer_id","created_at");--> statement-breakpoint
CREATE INDEX "messages_campaign_idx" ON "messages" USING btree ("campaign_id");--> statement-breakpoint
CREATE INDEX "messages_sent_at_idx" ON "messages" USING btree ("sent_at");--> statement-breakpoint
CREATE INDEX "messages_created_idx" ON "messages" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "purchases_customer_idx" ON "purchases" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "purchases_bill_no_idx" ON "purchases" USING btree ("bill_no");--> statement-breakpoint
CREATE INDEX "purchases_purchase_date_idx" ON "purchases" USING btree ("purchase_date");--> statement-breakpoint
CREATE INDEX "purchases_brand_idx" ON "purchases" USING btree ("brand_id");--> statement-breakpoint
CREATE INDEX "sessions_user_idx" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "vouchers_card_no_unique" ON "vouchers" USING btree ("card_no") WHERE "vouchers"."status" <> 'cancelled';--> statement-breakpoint
CREATE UNIQUE INDEX "vouchers_issue_purchase_unique" ON "vouchers" USING btree ("issue_purchase_id") WHERE "vouchers"."status" <> 'cancelled';--> statement-breakpoint
CREATE UNIQUE INDEX "vouchers_one_per_bill_unique" ON "vouchers" USING btree ("customer_id","issue_bill_no") WHERE "vouchers"."status" <> 'cancelled';--> statement-breakpoint
CREATE INDEX "vouchers_expires_active_idx" ON "vouchers" USING btree ("expires_on") WHERE "vouchers"."status" = 'active';--> statement-breakpoint
CREATE INDEX "vouchers_customer_idx" ON "vouchers" USING btree ("customer_id");--> statement-breakpoint
CREATE INDEX "vouchers_status_idx" ON "vouchers" USING btree ("status");