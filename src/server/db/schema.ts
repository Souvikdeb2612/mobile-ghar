/**
 * Database schema. SPEC §5 is the starting point; differences are recorded in
 * docs/decisions.md.
 *
 * Conventions: money is integer paise, times are UTC timestamptz, due dates and
 * other calendar days are `date` (read as 'YYYY-MM-DD' strings).
 */
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  customType,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return "bytea";
  },
});

const tstz = (name: string) => timestamp(name, { withTimezone: true });
const plainDate = (name: string) => date(name, { mode: "string" });

const timestamps = {
  createdAt: tstz("created_at").notNull().defaultNow(),
  updatedAt: tstz("updated_at")
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------

export const roleEnum = pgEnum("user_role", ["admin", "staff"]);
export const languageEnum = pgEnum("message_language", ["en", "hi", "bn", "as"]);
export const paymentTypeEnum = pgEnum("payment_type", ["cash", "finance"]);
export const recordSourceEnum = pgEnum("record_source", ["manual", "import"]);
export const emiStatusEnum = pgEnum("emi_status", ["active", "closed"]);
export const reminderKindEnum = pgEnum("reminder_kind", ["first", "second", "manual"]);
export const voucherStatusEnum = pgEnum("voucher_status", [
  "active",
  "redeemed",
  "expired",
  "cancelled",
]);
export const templateCategoryEnum = pgEnum("template_category", ["utility", "marketing"]);
export const templatePurposeEnum = pgEnum("template_purpose", ["emi_reminder", "offer"]);
export const headerTypeEnum = pgEnum("template_header_type", ["none", "image", "video"]);
export const campaignStatusEnum = pgEnum("campaign_status", [
  "draft",
  "queued",
  "sending",
  "done",
  "cancelled",
]);
export const messageStatusEnum = pgEnum("message_status", [
  "queued",
  "sent",
  "delivered",
  "read",
  "failed",
  "skipped",
]);
export const sendModeEnum = pgEnum("send_mode", ["dry_run", "allowlist", "live"]);
export const importKindEnum = pgEnum("import_kind", ["customers", "emi_payments", "vip_cards"]);
export const importStatusEnum = pgEnum("import_status", [
  "uploaded",
  "checked",
  "importing",
  "done",
  "failed",
  "cancelled",
]);

// ---------------------------------------------------------------------------
// Users and sessions (shape required by Better Auth; see docs/decisions.md)
// ---------------------------------------------------------------------------

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  // Better Auth needs an email. Staff sign in with a username, so this holds a
  // placeholder `<username>@users.invalid`.
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  username: text("username").notNull().unique(),
  displayUsername: text("display_username"),
  role: roleEnum("role").notNull().default("staff"),
  active: boolean("active").notNull().default(true),
  ...timestamps,
});

export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    expiresAt: tstz("expires_at").notNull(),
    token: text("token").notNull().unique(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    ...timestamps,
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

export const accounts = pgTable(
  "accounts",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: tstz("access_token_expires_at"),
    refreshTokenExpiresAt: tstz("refresh_token_expires_at"),
    scope: text("scope"),
    // argon2id hash
    password: text("password"),
    ...timestamps,
  },
  (t) => [index("accounts_user_idx").on(t.userId)],
);

export const verifications = pgTable("verifications", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: tstz("expires_at").notNull(),
  ...timestamps,
});

/** Sign-in attempts, for rate limiting. Rows older than a week are pruned. */
export const loginAttempts = pgTable(
  "login_attempts",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    username: text("username").notNull(),
    ip: text("ip"),
    success: boolean("success").notNull(),
    createdAt: tstz("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("login_attempts_username_idx").on(t.username, t.createdAt),
    index("login_attempts_ip_idx").on(t.ip, t.createdAt),
  ],
);

// ---------------------------------------------------------------------------
// Reference lists
// ---------------------------------------------------------------------------

export const lenders = pgTable("lenders", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  name: text("name").notNull().unique(),
  // Other names the lender appears under in imported files, such as a Tally
  // ledger ("TVS FINANCE LTD(DEBTOR)" for TVS Credit).
  aliases: text("aliases").array().notNull().default(sql`'{}'::text[]`),
  active: boolean("active").notNull().default(true),
  ...timestamps,
});

export const brands = pgTable("brands", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  name: text("name").notNull().unique(),
  // Other names that identify the brand in an item name, such as "SM-" for
  // Samsung model codes or "RM" for Realme.
  aliases: text("aliases").array().notNull().default(sql`'{}'::text[]`),
  active: boolean("active").notNull().default(true),
  ...timestamps,
});

// ---------------------------------------------------------------------------
// Imports
// ---------------------------------------------------------------------------

export const importJobs = pgTable(
  "import_jobs",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    kind: importKindEnum("kind").notNull(),
    fileName: text("file_name").notNull(),
    fileSize: integer("file_size").notNull(),
    // The uploaded file, kept only until the import finishes or is cancelled.
    fileData: bytea("file_data"),
    // The workbook sheet being imported; null for a CSV file, or a job from before sheets could be chosen.
    sheetName: text("sheet_name"),
    headers: jsonb("headers").$type<string[]>().notNull().default([]),
    rowCount: integer("row_count").notNull().default(0),
    mapping: jsonb("mapping").$type<Record<string, string>>(),
    status: importStatusEnum("status").notNull().default("uploaded"),
    counts: jsonb("counts").$type<ImportCounts>(),
    // Row-level report from the dry run or the import: { rows: [...] }
    report: jsonb("report").$type<ImportReport>(),
    errorMessage: text("error_message"),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    checkedAt: tstz("checked_at"),
    startedAt: tstz("started_at"),
    finishedAt: tstz("finished_at"),
    ...timestamps,
  },
  (t) => [index("import_jobs_created_idx").on(t.createdAt)],
);

export type ImportCounts = { new: number; updated: number; skipped: number; failed: number };
export type ImportRowOutcome = "new" | "updated" | "skipped" | "failed";
/** One row of an import report: the spreadsheet row, and the bill (or agreement) it is about. */
export type ImportReportRow = { row: number; outcome: ImportRowOutcome; reasons: string[]; ref?: string };
/** `ledgers`: how each Tally ledger in the file was read (cash, or finance with which lender). */
export type ImportReport = { rows: ImportReportRow[]; truncated: boolean; ledgers?: Array<{ ledger: string; reading: string; rows: number }> };

// ---------------------------------------------------------------------------
// Customers, purchases and EMIs
// ---------------------------------------------------------------------------

export const customers = pgTable(
  "customers",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    /** Null when a Tally bill had a mobile number but no buyer name (SPEC §3.2). Shown with customerLabel. */
    name: text("name"),
    mobile: text("mobile").notNull().unique(),
    altMobile: text("alt_mobile"),
    address: text("address"),
    dob: plainDate("dob"),
    language: languageEnum("language").notNull().default("en"),
    // EMI reminders go only to customers who agreed (SPEC §3.4); Meta needs opt-in for every template.
    remindersOptIn: boolean("reminders_opt_in").notNull().default(false),
    remindersOptInAt: tstz("reminders_opt_in_at"),
    remindersOptInSource: text("reminders_opt_in_source"),
    /** When the customer withdrew it, so an import of an older sheet can't add it back. */
    remindersWithdrawnAt: tstz("reminders_withdrawn_at"),
    offersOptIn: boolean("offers_opt_in").notNull().default(false),
    offersOptInAt: tstz("offers_opt_in_at"),
    offersOptInSource: text("offers_opt_in_source"),
    offersWithdrawnAt: tstz("offers_withdrawn_at"),
    optedOutAt: tstz("opted_out_at"),
    optOutReason: text("opt_out_reason"),
    notes: text("notes"),
    source: recordSourceEnum("source").notNull().default("manual"),
    importId: integer("import_id").references(() => importJobs.id),
    createdBy: text("created_by").references(() => users.id),
    archivedAt: tstz("archived_at"),
    ...timestamps,
  },
  (t) => [
    index("customers_name_trgm_idx").using("gin", sql`${t.name} gin_trgm_ops`),
    index("customers_alt_mobile_idx").on(t.altMobile),
    index("customers_created_idx").on(t.createdAt),
    check("customers_mobile_e164", sql`${t.mobile} ~ '^\\+91[6-9][0-9]{9}$'`),
    check(
      "customers_alt_mobile_e164",
      sql`${t.altMobile} is null or ${t.altMobile} ~ '^\\+91[6-9][0-9]{9}$'`,
    ),
  ],
);

export const purchases = pgTable(
  "purchases",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    customerId: integer("customer_id")
      .notNull()
      .references(() => customers.id),
    billNo: text("bill_no").notNull(),
    purchaseDate: plainDate("purchase_date").notNull(),
    brandId: integer("brand_id").references(() => brands.id),
    model: text("model"),
    variant: text("variant"),
    colour: text("colour"),
    // Accessories and other items have no IMEI.
    isPhone: boolean("is_phone").notNull().default(true),
    imei1: text("imei1").unique(),
    imei2: text("imei2").unique(),
    amountPaise: integer("amount_paise").notNull(),
    paymentType: paymentTypeEnum("payment_type").notNull(),
    lenderId: integer("lender_id").references(() => lenders.id),
    source: recordSourceEnum("source").notNull().default("manual"),
    importId: integer("import_id").references(() => importJobs.id),
    createdBy: text("created_by").references(() => users.id),
    archivedAt: tstz("archived_at"),
    ...timestamps,
  },
  (t) => [
    index("purchases_customer_idx").on(t.customerId),
    index("purchases_bill_no_idx").on(t.billNo),
    // The number at the end of a bill number, without leading zeros, so a
    // search for 1234 finds MG/SIL/1234 (SPEC §3.2).
    index("purchases_bill_tail_idx").on(sql`ltrim(regexp_replace(${t.billNo}, '^.*[/-]', ''), '0')`),
    index("purchases_purchase_date_idx").on(t.purchaseDate),
    index("purchases_brand_idx").on(t.brandId),
    check("purchases_imei1_format", sql`${t.imei1} is null or ${t.imei1} ~ '^[0-9]{15}$'`),
    check("purchases_imei2_format", sql`${t.imei2} is null or ${t.imei2} ~ '^[0-9]{15}$'`),
    check("purchases_imeis_differ", sql`${t.imei2} is null or ${t.imei2} <> ${t.imei1}`),
    check("purchases_imei2_needs_imei1", sql`${t.imei2} is null or ${t.imei1} is not null`),
    check("purchases_phone_needs_imei", sql`not ${t.isPhone} or ${t.imei1} is not null`),
    check(
      "purchases_finance_needs_lender",
      sql`${t.paymentType} <> 'finance' or ${t.lenderId} is not null`,
    ),
    check("purchases_amount_nonnegative", sql`${t.amountPaise} >= 0`),
  ],
);

/**
 * Every IMEI in use, from either slot of any purchase. Its primary key makes an
 * IMEI unique across imei1 and imei2. Maintained by a trigger on purchases
 * (see the custom migration), never written by the app.
 */
export const purchaseImeis = pgTable("purchase_imeis", {
  imei: text("imei").primaryKey(),
  purchaseId: integer("purchase_id")
    .notNull()
    .references(() => purchases.id),
  slot: smallint("slot").notNull(),
});

export const emiPlans = pgTable(
  "emi_plans",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    purchaseId: integer("purchase_id")
      .notNull()
      .unique()
      .references(() => purchases.id),
    lenderId: integer("lender_id")
      .notNull()
      .references(() => lenders.id),
    agreementNo: text("agreement_no"),
    downPaymentPaise: integer("down_payment_paise"),
    emiAmountPaise: integer("emi_amount_paise").notNull(),
    // All the EMIs, including any paid in advance at the purchase.
    tenureMonths: smallint("tenure_months").notNull(),
    // EMIs paid in advance at the purchase: instalments 1 to this number, counted as paid.
    advanceEmis: smallint("advance_emis").notNull().default(0),
    // The first EMI due after the purchase (after any advance EMIs).
    firstDueDate: plainDate("first_due_date").notNull(),
    // Includes the EMIs paid in advance.
    paidAmountPaise: integer("paid_amount_paise").notNull().default(0),
    paidUpdatedAt: tstz("paid_updated_at"),
    paidUpdatedBy: text("paid_updated_by").references(() => users.id),
    // Due date of the next unpaid instalment; null once everything is paid.
    nextDueDate: plainDate("next_due_date"),
    status: emiStatusEnum("status").notNull().default("active"),
    closedAt: tstz("closed_at"),
    closedBy: text("closed_by").references(() => users.id),
    closeReason: text("close_reason"),
    archivedAt: tstz("archived_at"),
    ...timestamps,
  },
  (t) => [
    index("emi_plans_next_due_active_idx")
      .on(t.nextDueDate)
      .where(sql`${t.status} = 'active' and ${t.archivedAt} is null`),
    index("emi_plans_agreement_idx").on(t.agreementNo),
    index("emi_plans_lender_idx").on(t.lenderId),
    check("emi_plans_emi_positive", sql`${t.emiAmountPaise} > 0`),
    check("emi_plans_tenure_range", sql`${t.tenureMonths} between 1 and 120`),
    check("emi_plans_down_payment_nonnegative", sql`${t.downPaymentPaise} is null or ${t.downPaymentPaise} >= 0`),
    check("emi_plans_advance_range", sql`${t.advanceEmis} >= 0 and ${t.advanceEmis} < ${t.tenureMonths}`),
    check(
      "emi_plans_paid_range",
      sql`${t.paidAmountPaise} >= 0 and ${t.paidAmountPaise}::bigint >= ${t.emiAmountPaise}::bigint * ${t.advanceEmis} and ${t.paidAmountPaise}::bigint <= ${t.emiAmountPaise}::bigint * ${t.tenureMonths}`,
    ),
  ],
);

// ---------------------------------------------------------------------------
// WhatsApp
// ---------------------------------------------------------------------------

export type TemplateVariableSource =
  | "customer_name"
  | "phone_model"
  | "emi_amount"
  | "due_date"
  | "lender"
  | "text";
export type TemplateVariable = { source: TemplateVariableSource; label: string };

export const messageTemplates = pgTable(
  "message_templates",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    // Our name for the template, shared by its language versions (offers pick this).
    name: text("name").notNull(),
    // The customer language this version serves.
    language: languageEnum("language").notNull(),
    // Template name exactly as approved in WhatsApp Manager. Usually the same as
    // `name`, but Meta has no Assamese, so an Assamese version is a separate
    // template (e.g. emi_reminder_as) approved under another language code.
    metaName: text("meta_name").notNull(),
    // Language code the template was approved under in WhatsApp Manager, e.g. en, en_US, hi, bn.
    metaLanguageCode: text("meta_language_code").notNull(),
    // Gupshup's ID for this template and language, from the Gupshup console.
    // Needed only when sending through Gupshup (WHATSAPP_PROVIDER=gupshup).
    gupshupTemplateId: text("gupshup_template_id"),
    category: templateCategoryEnum("category").notNull(),
    purpose: templatePurposeEnum("purpose").notNull(),
    // Body text with {{1}}, {{2}}… placeholders, copied from WhatsApp Manager. Used for previews.
    body: text("body").notNull(),
    // One entry per placeholder, in order.
    variables: jsonb("variables").$type<TemplateVariable[]>().notNull().default([]),
    headerType: headerTypeEnum("header_type").notNull().default("none"),
    buttonText: text("button_text"),
    active: boolean("active").notNull().default(true),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("message_templates_name_language_unique").on(t.name, t.language),
    uniqueIndex("message_templates_meta_unique").on(t.metaName, t.metaLanguageCode),
    check(
      "message_templates_category_purpose",
      sql`(${t.category} = 'utility' and ${t.purpose} = 'emi_reminder') or (${t.category} = 'marketing' and ${t.purpose} = 'offer')`,
    ),
  ],
);

export type CampaignFilters = {
  brandIds?: number[];
  model?: string;
  lenderIds?: number[];
  paymentType?: "cash" | "finance";
  purchasedFrom?: string;
  purchasedTo?: string;
  activeEmi?: "yes" | "no";
  languages?: Array<"en" | "hi" | "bn" | "as">;
};
export type CampaignParams = {
  // Values for "text" variables, keyed by placeholder number.
  text: Record<string, string>;
  headerMediaUrl?: string;
};

export const campaigns = pgTable(
  "campaigns",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    name: text("name").notNull(),
    // The registry `name` of the template used.
    templateName: text("template_name").notNull(),
    filters: jsonb("filters").$type<CampaignFilters>().notNull(),
    params: jsonb("params").$type<CampaignParams>().notNull(),
    recipientCount: integer("recipient_count").notNull(),
    excludedCounts: jsonb("excluded_counts").$type<Record<string, number>>().notNull().default({}),
    estCostPaise: integer("est_cost_paise").notNull(),
    status: campaignStatusEnum("status").notNull().default("queued"),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    sentAt: tstz("sent_at"),
    completedAt: tstz("completed_at"),
    cancelledAt: tstz("cancelled_at"),
    cancelledBy: text("cancelled_by").references(() => users.id),
    ...timestamps,
  },
  (t) => [index("campaigns_created_idx").on(t.createdAt)],
);

export type MessageParams = { body: string[]; headerMediaUrl?: string };

export const messages = pgTable(
  "messages",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    customerId: integer("customer_id")
      .notNull()
      .references(() => customers.id),
    templateId: integer("template_id")
      .notNull()
      .references(() => messageTemplates.id),
    campaignId: integer("campaign_id").references(() => campaigns.id),
    emiPlanId: integer("emi_plan_id").references(() => emiPlans.id),
    category: templateCategoryEnum("category").notNull(),
    // Recipient at the time the message was queued.
    toMobile: text("to_mobile").notNull(),
    language: languageEnum("language").notNull(),
    params: jsonb("params").$type<MessageParams>().notNull(),
    // The id the provider returned when it accepted the message: WhatsApp's
    // message id through Meta, or Gupshup's message id through Gupshup.
    // Delivery reports are matched on it.
    wamid: text("wamid").unique(),
    status: messageStatusEnum("status").notNull().default("queued"),
    // Meta's error code, or our reason for skipping (e.g. dry_run, opted_out).
    errorCode: text("error_code"),
    errorTitle: text("error_title"),
    estCostPaise: integer("est_cost_paise").notNull().default(0),
    sendMode: sendModeEnum("send_mode"),
    attempts: smallint("attempts").notNull().default(0),
    nextAttemptAt: tstz("next_attempt_at"),
    createdBy: text("created_by").references(() => users.id),
    sentAt: tstz("sent_at"),
    deliveredAt: tstz("delivered_at"),
    readAt: tstz("read_at"),
    failedAt: tstz("failed_at"),
    ...timestamps,
  },
  (t) => [
    index("messages_queue_idx").on(t.category, t.createdAt).where(sql`${t.status} = 'queued'`),
    index("messages_customer_idx").on(t.customerId, t.createdAt),
    index("messages_campaign_idx").on(t.campaignId),
    index("messages_sent_at_idx").on(t.sentAt),
    index("messages_created_idx").on(t.createdAt),
  ],
);

export const emiReminders = pgTable(
  "emi_reminders",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    emiPlanId: integer("emi_plan_id")
      .notNull()
      .references(() => emiPlans.id),
    instalmentNo: smallint("instalment_no").notNull(),
    dueDate: plainDate("due_date").notNull(),
    kind: reminderKindEnum("kind").notNull(),
    messageId: integer("message_id").references(() => messages.id),
    createdBy: text("created_by").references(() => users.id),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("emi_reminders_auto_unique")
      .on(t.emiPlanId, t.instalmentNo, t.kind)
      .where(sql`${t.kind} <> 'manual'`),
    index("emi_reminders_plan_idx").on(t.emiPlanId),
  ],
);

export const inboundEvents = pgTable(
  "inbound_events",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    wamid: text("wamid").notNull().unique(),
    customerId: integer("customer_id").references(() => customers.id),
    fromMobile: text("from_mobile").notNull(),
    receivedAt: tstz("received_at").notNull(),
    isOptOut: boolean("is_opt_out").notNull().default(false),
    isOptIn: boolean("is_opt_in").notNull().default(false),
    keyword: text("keyword"),
    createdAt: tstz("created_at").notNull().defaultNow(),
  },
  (t) => [index("inbound_events_customer_idx").on(t.customerId)],
);

// ---------------------------------------------------------------------------
// Rewards
// ---------------------------------------------------------------------------

export const rewardSlabs = pgTable(
  "reward_slabs",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    minPaise: integer("min_paise").notNull(),
    // Null means no upper limit.
    maxPaise: integer("max_paise"),
    rewardPaise: integer("reward_paise").notNull(),
    active: boolean("active").notNull().default(true),
    ...timestamps,
  },
  (t) => [
    check("reward_slabs_min_nonnegative", sql`${t.minPaise} >= 0`),
    check("reward_slabs_range", sql`${t.maxPaise} is null or ${t.maxPaise} >= ${t.minPaise}`),
    check("reward_slabs_reward_positive", sql`${t.rewardPaise} > 0`),
  ],
);

export const vouchers = pgTable(
  "vouchers",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    customerId: integer("customer_id")
      .notNull()
      .references(() => customers.id),
    issuePurchaseId: integer("issue_purchase_id")
      .notNull()
      .references(() => purchases.id),
    // Bill that earned the voucher (copied from the purchase), for the one-per-bill rule.
    issueBillNo: text("issue_bill_no").notNull(),
    cardNo: text("card_no").notNull(),
    // The reward, worked out from the next phone's price when the card is used; empty until then.
    // Vouchers issued before 25 December 2026 had their amount from the day they were issued.
    amountPaise: integer("amount_paise"),
    // The next phone's price before the reward came off, as typed by staff.
    redeemPricePaise: integer("redeem_price_paise"),
    issuedAt: tstz("issued_at").notNull().defaultNow(),
    // Last day the voucher can be used (Asia/Kolkata).
    expiresOn: plainDate("expires_on").notNull(),
    status: voucherStatusEnum("status").notNull().default("active"),
    redeemedPurchaseId: integer("redeemed_purchase_id").references(() => purchases.id),
    redeemedAt: tstz("redeemed_at"),
    expiredAt: tstz("expired_at"),
    cancelledAt: tstz("cancelled_at"),
    cancelledReason: text("cancelled_reason"),
    cancelledBy: text("cancelled_by").references(() => users.id),
    issuedBy: text("issued_by").references(() => users.id),
    redeemedBy: text("redeemed_by").references(() => users.id),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("vouchers_card_no_unique").on(t.cardNo).where(sql`${t.status} <> 'cancelled'`),
    uniqueIndex("vouchers_issue_purchase_unique")
      .on(t.issuePurchaseId)
      .where(sql`${t.status} <> 'cancelled'`),
    uniqueIndex("vouchers_one_per_bill_unique")
      .on(t.customerId, t.issueBillNo)
      .where(sql`${t.status} <> 'cancelled'`),
    index("vouchers_expires_active_idx").on(t.expiresOn).where(sql`${t.status} = 'active'`),
    index("vouchers_customer_idx").on(t.customerId),
    index("vouchers_status_idx").on(t.status),
    check(
      "vouchers_not_redeemed_on_issue_bill",
      sql`${t.redeemedPurchaseId} is null or ${t.redeemedPurchaseId} <> ${t.issuePurchaseId}`,
    ),
    check(
      "vouchers_redeemed_has_purchase",
      sql`${t.status} <> 'redeemed' or ${t.redeemedPurchaseId} is not null`,
    ),
    check("vouchers_redeemed_has_amount", sql`${t.status} <> 'redeemed' or ${t.amountPaise} is not null`),
    check("vouchers_amount_positive", sql`${t.amountPaise} > 0`),
  ],
);

// ---------------------------------------------------------------------------
// Settings and audit
// ---------------------------------------------------------------------------

export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedBy: text("updated_by").references(() => users.id),
  ...timestamps,
});

/** Append-only: a trigger rejects UPDATE and DELETE (see the custom migration). */
export const auditLog = pgTable(
  "audit_log",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    // Null for automatic actions by the system.
    actorId: text("actor_id").references(() => users.id),
    action: text("action").notNull(),
    entity: text("entity").notNull(),
    entityId: text("entity_id").notNull(),
    // The customer the change concerns, when there is one, for filtering.
    customerId: integer("customer_id").references(() => customers.id),
    before: jsonb("before"),
    after: jsonb("after"),
    createdAt: tstz("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("audit_log_created_idx").on(t.createdAt),
    index("audit_log_entity_idx").on(t.entity, t.entityId),
    index("audit_log_customer_idx").on(t.customerId, t.createdAt),
    index("audit_log_actor_idx").on(t.actorId, t.createdAt),
    index("audit_log_action_idx").on(t.action, t.createdAt),
  ],
);

// Each loaded Tally company has an independent, revocable write-only credential.
export const tallySources = pgTable("tally_sources", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  company: text("company").notNull(),
  startDate: plainDate("start_date").notNull(),
  // Supplier purchases go back further than sales, to cost phones already in stock. Never after startDate.
  purchaseStartDate: plainDate("purchase_start_date").notNull(),
  tokenHash: text("token_hash").unique(),
  lastSyncAt: tstz("last_sync_at"),
  lastPurchaseSyncAt: tstz("last_purchase_sync_at"),
  lastJournalSyncAt: tstz("last_journal_sync_at"),
  ...timestamps,
}, (t) => [uniqueIndex("tally_company_unique").on(sql`lower(${t.company})`)]);

export const tallyReceipts = pgTable("tally_receipts", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  sourceId: integer("source_id").notNull().references(() => tallySources.id),
  guid: text("guid").notNull(),
  revision: bigint("revision", { mode: "number" }).notNull(),
  digest: text("digest").notNull(),
  billNo: text("bill_no").notNull(),
  saleDate: plainDate("sale_date").notNull(),
  status: text("status").$type<"saved" | "cancelled" | "review">().notNull(),
  issue: text("issue"),
  links: jsonb("links").$type<Array<{ id: number; hash: string }>>().notNull(),
  // The bill's Party A/c. When it is the customer's own ledger, the journals that settle it show how they paid.
  // Null for bills synced before it was kept, until the connector sends them again.
  partyLedger: text("party_ledger"),
  ...timestamps,
}, (t) => [
  uniqueIndex("tally_receipt_unique").on(t.sourceId, t.guid),
  index("tally_review_idx").on(t.sourceId, t.status, t.updatedAt),
  index("tally_receipt_party_idx").on(t.sourceId, sql`lower(${t.partyLedger})`),
  index("tally_receipt_links_idx").using("gin", t.links.op("jsonb_path_ops")),
]);

export type SupplierVoucherItem = {
  name: string;
  quantity: number | null;
  ratePaise: number | null;
  amountPaise: number | null;
  imeis: string[];
};

/** Stock-in vouchers from suppliers, separate from customer purchases. */
export const tallySupplierVouchers = pgTable("tally_supplier_vouchers", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  sourceId: integer("source_id").notNull().references(() => tallySources.id),
  guid: text("guid").notNull(),
  revision: bigint("revision", { mode: "number" }).notNull(),
  digest: text("digest").notNull(),
  voucherNo: text("voucher_no").notNull(),
  supplierReference: text("supplier_reference"),
  voucherDate: plainDate("voucher_date").notNull(),
  supplier: text("supplier").notNull(),
  invoicePaise: integer("invoice_paise"),
  items: jsonb("items").$type<SupplierVoucherItem[]>().notNull(),
  status: text("status").$type<"saved" | "cancelled" | "review">().notNull(),
  issue: text("issue"),
  ...timestamps,
}, (t) => [
  uniqueIndex("tally_supplier_voucher_unique").on(t.sourceId, t.guid),
  index("tally_supplier_voucher_date_idx").on(t.voucherDate),
  index("tally_supplier_voucher_status_idx").on(t.sourceId, t.status),
]);

/** One ledger line of a journal: debit or credit, in paise. */
export type JournalEntry = { ledger: string; debit: boolean; amountPaise: number };

/**
 * Journal vouchers. The shop settles a customer's ledger with one, debiting
 * Cash, UPI, card and the lender, so they show how much was financed and how
 * much the customer paid.
 */
export const tallyJournals = pgTable("tally_journals", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  sourceId: integer("source_id").notNull().references(() => tallySources.id),
  guid: text("guid").notNull(),
  revision: bigint("revision", { mode: "number" }).notNull(),
  digest: text("digest").notNull(),
  voucherNo: text("voucher_no").notNull(),
  voucherDate: plainDate("voucher_date").notNull(),
  narration: text("narration").notNull(),
  entries: jsonb("entries").$type<JournalEntry[]>().notNull(),
  // Lower-case ledger names of the entries, to find a customer's journals.
  ledgers: text("ledgers").array().notNull(),
  status: text("status").$type<"saved" | "cancelled" | "review">().notNull(),
  issue: text("issue"),
  ...timestamps,
}, (t) => [
  uniqueIndex("tally_journal_unique").on(t.sourceId, t.guid),
  index("tally_journal_ledgers_idx").using("gin", t.ledgers),
  index("tally_journal_status_idx").on(t.sourceId, t.status),
]);
