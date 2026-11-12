import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addMonthsClamped, todayIST } from "@/lib/dates";
import { auditLog, vouchers } from "@/server/db/schema";
import { PermissionError } from "@/server/errors";
import { createCustomer } from "@/server/services/customers";
import { createPurchase } from "@/server/services/purchases";
import { search } from "@/server/services/search";
import { cancelVoucher, expireVouchers, issueVoucher, redeemVoucher } from "@/server/services/vouchers";
import { customerInput, freshDatabase, purchaseInput, type TestContext } from "../support/db";

let t: TestContext;
let customerId: number;

beforeAll(async () => {
  t = await freshDatabase();
  customerId = await createCustomer(t.db, t.staff, customerInput());
});
afterAll(() => t.close());

const buy = (overrides: Record<string, unknown> = {}) =>
  createPurchase(t.db, t.staff, customerId, purchaseInput({ purchaseDate: todayIST(), ...overrides }));

describe("issuing vouchers (SPEC §3.5)", () => {
  it("issues by slab with six months' validity", async () => {
    const purchaseId = await buy({ amount: 15_000_00 });
    const id = await issueVoucher(t.db, t.staff, { purchaseId, cardNo: " vc 0001 " });
    const [v] = await t.db.select().from(vouchers).where(eq(vouchers.id, id));
    expect(v).toMatchObject({ cardNo: "VC0001", amountPaise: 500_00, status: "active", expiresOn: addMonthsClamped(todayIST(), 6) });
    const logs = await t.db.select().from(auditLog).where(and(eq(auditLog.action, "voucher.issued"), eq(auditLog.entityId, String(id))));
    expect(logs).toHaveLength(1);
  });

  it("issues nothing below ₹10,000", async () => {
    const purchaseId = await buy({ amount: 9_999_00 });
    await expect(issueVoucher(t.db, t.staff, { purchaseId, cardNo: "VC0002" })).rejects.toThrow(/No reward slab/);
  });

  it("issues one voucher per bill and keeps card numbers unique", async () => {
    const billNo = "T/SHARED";
    const first = await buy({ billNo, amount: 25_000_00 });
    const second = await buy({ billNo, amount: 30_000_00 });
    await issueVoucher(t.db, t.staff, { purchaseId: first, cardNo: "VC0003" });
    await expect(issueVoucher(t.db, t.staff, { purchaseId: first, cardNo: "VC0004" })).rejects.toThrow(/already has a voucher/);
    await expect(issueVoucher(t.db, t.staff, { purchaseId: second, cardNo: "VC0004" })).rejects.toThrow(/already has a voucher/);
    const other = await buy({ amount: 25_000_00 });
    await expect(issueVoucher(t.db, t.staff, { purchaseId: other, cardNo: "VC0003" })).rejects.toThrow(/already on another voucher/);
  });
});

describe("redeeming vouchers", () => {
  it("redeems once, never on the bill that earned it, never when expired or cancelled", async () => {
    const earned = await buy({ amount: 45_000_00 });
    await issueVoucher(t.db, t.staff, { purchaseId: earned, cardNo: "VC0100" });
    await expect(redeemVoucher(t.db, t.staff, { cardNo: "VC0100", purchaseId: earned })).rejects.toThrow(/bill that earned it/);

    const next = await buy({ amount: 5_000_00, isPhone: false, imei1: null });
    await redeemVoucher(t.db, t.staff, { cardNo: "VC0100", purchaseId: next });
    const another = await buy({ amount: 5_000_00, isPhone: false, imei1: null });
    await expect(redeemVoucher(t.db, t.staff, { cardNo: "VC0100", purchaseId: another })).rejects.toThrow(/already been used/);

    const expiredFrom = await buy({ amount: 45_000_00 });
    const expiredId = await issueVoucher(t.db, t.staff, { purchaseId: expiredFrom, cardNo: "VC0101" });
    await t.db.update(vouchers).set({ expiresOn: "2020-01-01" }).where(eq(vouchers.id, expiredId));
    await expect(redeemVoucher(t.db, t.staff, { cardNo: "VC0101", purchaseId: another })).rejects.toThrow(/expired/);

    const cancelledFrom = await buy({ amount: 45_000_00 });
    const cancelledId = await issueVoucher(t.db, t.staff, { purchaseId: cancelledFrom, cardNo: "VC0102" });
    await expect(cancelVoucher(t.db, t.staff, cancelledId, "typo")).rejects.toBeInstanceOf(PermissionError);
    await cancelVoucher(t.db, t.admin, cancelledId, "Card number typed wrongly");
    await expect(redeemVoucher(t.db, t.staff, { cardNo: "VC0102", purchaseId: another })).rejects.toThrow(/cancelled/);
  });

  it("can't be used twice even when two people try at the same moment", async () => {
    const earned = await buy({ amount: 45_000_00 });
    await issueVoucher(t.db, t.staff, { purchaseId: earned, cardNo: "VC0200" });
    const a = await buy({ amount: 5_000_00, isPhone: false, imei1: null });
    const b = await buy({ amount: 5_000_00, isPhone: false, imei1: null });
    const results = await Promise.allSettled([
      redeemVoucher(t.db, t.staff, { cardNo: "VC0200", purchaseId: a }),
      redeemVoucher(t.db, t.admin, { cardNo: "VC0200", purchaseId: b }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
    const redeemed = await t.db.select().from(auditLog).where(eq(auditLog.action, "voucher.redeemed"));
    expect(redeemed.filter((r) => (r.after as { cardNo?: string }).cardNo === "VC0200")).toHaveLength(1);
  });
});

describe("nightly expiry", () => {
  it("marks past-date vouchers expired and logs it as the system", async () => {
    const earned = await buy({ amount: 45_000_00 });
    const id = await issueVoucher(t.db, t.staff, { purchaseId: earned, cardNo: "VC0300" });
    await t.db.update(vouchers).set({ expiresOn: "2026-01-01" }).where(eq(vouchers.id, id));
    expect(await expireVouchers(t.db)).toBeGreaterThanOrEqual(1);
    const [v] = await t.db.select().from(vouchers).where(eq(vouchers.id, id));
    expect(v!.status).toBe("expired");
    const [log] = await t.db.select().from(auditLog).where(and(eq(auditLog.action, "voucher.expired"), eq(auditLog.entityId, String(id))));
    expect(log!.actorId).toBeNull();
  });
});

describe("VIP cards (SPEC §9 Q5)", () => {
  it("finds the customer by the card number on their voucher", async () => {
    const purchaseId = await buy({ amount: 20_000_00 });
    await issueVoucher(t.db, t.staff, { purchaseId, cardNo: "MG-0042" });
    const { query, results } = await search(t.db, "mg-0042");
    expect(query).toEqual({ kind: "code", code: "MG-0042" });
    expect(results).toEqual([expect.objectContaining({ customerId, matchedOn: "Voucher card MG-0042 (active)" })]);
  });

  it("keeps no VIP card number on the customer", async () => {
    const { rows } = await t.db.execute(
      sql`select column_name from information_schema.columns where table_name = 'customers' and column_name = 'vip_card_no'`,
    );
    expect(rows).toHaveLength(0);
  });
});
