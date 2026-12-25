ALTER TYPE "public"."import_kind" ADD VALUE 'vip_cards';--> statement-breakpoint
ALTER TABLE "vouchers" ALTER COLUMN "amount_paise" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "vouchers" ADD COLUMN "redeem_price_paise" integer;--> statement-breakpoint
ALTER TABLE "vouchers" ADD CONSTRAINT "vouchers_redeemed_has_amount" CHECK ("vouchers"."status" <> 'redeemed' or "vouchers"."amount_paise" is not null);