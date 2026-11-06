/** Errors whose message is safe and useful to show to the person using the app. */
export class UserError extends Error {
  constructor(
    message: string,
    public readonly field?: string,
  ) {
    super(message);
    this.name = "UserError";
  }
}

export class PermissionError extends UserError {
  constructor(message = "You don't have permission to do that. Ask the admin.") {
    super(message);
    this.name = "PermissionError";
  }
}

export class NotFoundError extends UserError {
  constructor(message = "That record doesn't exist or has been archived.") {
    super(message);
    this.name = "NotFoundError";
  }
}

type PgError = { code: string; constraint?: string; detail?: string };

/** Finds the node-postgres error inside a Drizzle error, if there is one. */
export function findPgError(err: unknown): PgError | null {
  let cur: unknown = err;
  for (let i = 0; i < 5 && cur; i++) {
    if (typeof cur === "object" && cur !== null && "code" in cur && typeof (cur as PgError).code === "string" && /^[0-9A-Z]{5}$/.test((cur as PgError).code)) {
      return cur as PgError;
    }
    cur = (cur as { cause?: unknown }).cause;
  }
  return null;
}

const UNIQUE_MESSAGES: Record<string, [string, string?]> = {
  customers_mobile_unique: ["Another customer already has this mobile number.", "mobile"],
  customers_vip_card_no_unique: ["This VIP card number belongs to another customer.", "vipCardNo"],
  purchase_imeis_pkey: ["This IMEI is already recorded on another purchase.", "imei1"],
  purchases_imei1_unique: ["This IMEI is already recorded on another purchase.", "imei1"],
  purchases_imei2_unique: ["IMEI 2 is already recorded on another purchase.", "imei2"],
  emi_plans_purchase_id_unique: ["This purchase already has an EMI plan."],
  vouchers_card_no_unique: ["This card number is already on another voucher.", "cardNo"],
  vouchers_issue_purchase_unique: ["This purchase already has a voucher."],
  vouchers_one_per_bill_unique: ["This bill already has a voucher. Only one voucher is issued per bill."],
  users_username_unique: ["That username is taken.", "username"],
  users_email_unique: ["That username is taken.", "username"],
  lenders_name_unique: ["That lender is already in the list.", "name"],
  brands_name_unique: ["That brand is already in the list.", "name"],
  message_templates_name_language_unique: ["This template already has a version in that language.", "language"],
  message_templates_meta_unique: [
    "That WhatsApp Manager name and language code are already registered.",
    "metaName",
  ],
};

/** Turns known constraint violations into a UserError; returns null otherwise. */
export function friendlyDbError(err: unknown): UserError | null {
  const pg = findPgError(err);
  if (!pg) return null;
  if (pg.code === "23505") {
    const known = pg.constraint ? UNIQUE_MESSAGES[pg.constraint] : undefined;
    if (known) return new UserError(known[0], known[1]);
    return new UserError("That value is already in use by another record.");
  }
  if (pg.code === "23514") return new UserError("Some details aren't valid. Check the form and try again.");
  if (pg.code === "23503") return new UserError("This refers to a record that doesn't exist.");
  return null;
}
