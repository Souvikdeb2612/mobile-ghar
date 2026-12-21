/**
 * Who can do what (SPEC §3.7). Checked on the server for every action; the UI
 * uses the same table only to hide what a person can't use.
 */

export type Role = "admin" | "staff";

const BOTH: readonly Role[] = ["admin", "staff"];
const ADMIN: readonly Role[] = ["admin"];

export const PERMISSIONS = {
  /** View dashboard, search, customers, purchases, EMIs and the message log. */
  view: BOTH,
  /** Add or edit customers, purchases and EMIs; update paid amounts. */
  editRecords: BOTH,
  /** Send an EMI reminder to one customer. */
  sendReminder: BOTH,
  /** Issue and redeem vouchers. */
  issueRedeemVouchers: BOTH,
  /** Cancel vouchers. */
  cancelVouchers: ADMIN,
  /** Archive or restore any record; close an EMI plan by hand; clear an opt-out. */
  archive: ADMIN,
  /** Create and send offers. */
  sendOffers: ADMIN,
  /** Run data imports. */
  runImports: ADMIN,
  /** View the activity log. */
  viewActivity: ADMIN,
  /** View store-wide reporting, including supplier costs. */
  viewReports: ADMIN,
  /** Change settings and manage users. */
  manageSettings: ADMIN,
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export function can(role: Role | "system" | null | undefined, permission: Permission): boolean {
  if (role === "system") return true;
  if (!role) return false;
  return (PERMISSIONS[permission] as readonly Role[]).includes(role);
}
