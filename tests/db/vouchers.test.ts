import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addMonthsClamped, todayIST } from "@/lib/dates";
import { auditLog, vouchers } from "@/server/db/schema";
import { PermissionError } from "@/server/errors";
import { createCustomer } from "@/server/services/customers";
import { createPurchase } from "@/server/services/purchases";
import { search } from "@/server/services/search";
import { cancelVoucher, expireVouchers, issueVoucher, redeemVoucher } from "@/server/services/vouchers";
import { SETTING_DEFAULTS, updateSetting } from "@/server/settings";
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
  it("issues a card with six months' validity and no amount yet", async () => {
    const purchaseId = await buy({ amount: 15_000_00 });
    const id = await issueVoucher(t.db, t.staff, { purchaseId, cardNo: " vc 0001 " });
    const [v] = await t.db.select().from(vouchers).where(eq(vouchers.id, id));
    expect(v).toMatchObject({ cardNo: "VC0001", amountPaise: null, status: "active", expiresOn: addMonthsClamped(todayIST(), 6) });
    const logs = await t.db.select().from(auditLog).where(and(eq(auditLog.action, "voucher.issued"), eq(auditLog.entityId, String(id))));
    expect(logs).toHaveLength(1);
  });

  it("issues a card with any bill, whatever its amount", async () => {
    const purchaseId = await buy({ amount: 499_00, isPhone: false, imei1: null });
    const id = await issueVoucher(t.db, t.staff, { purchaseId, cardNo: "VC0002" });
    const [v] = await t.db.select().from(vouchers).where(eq(vouchers.id, id));
    expect(v).toMatchObject({ cardNo: "VC0002", amountPaise: null, status: "active" });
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
  const redeem = (cardNo: string, purchaseId: number, rupees: number | null) =>
    redeemVoucher(t.db, t.staff, { cardNo, purchaseId, pricePaise: rupees === null ? null : rupees * 100 });

  it("takes the reward from the next phone's price, once, never on the bill it came with, never when expired or cancelled", async () => {
    const earned = await buy({ amount: 15_000_00 });
    const id = await issueVoucher(t.db, t.staff, { purchaseId: earned, cardNo: "VC0100" });
    await expect(redeem("VC0100", earned, 15_000)).rejects.toThrow(/bill that earned it/);

    // ₹40,999 before the ₹1,000 reward: the bill alone would be in the ₹750 slab.
    const next = await buy({ amount: 39_999_00 });
    await expect(redeem("VC0100", next, null)).rejects.toThrow(/Enter the phone's price/);
    await redeem("VC0100", next, 40_999);
    const [used] = await t.db.select().from(vouchers).where(eq(vouchers.id, id));
    expect(used).toMatchObject({ status: "redeemed", amountPaise: 1_000_00, redeemPricePaise: 40_999_00, redeemedPurchaseId: next, redeemedBy: t.staff.id });
    const [entry] = await t.db.select().from(auditLog).where(and(eq(auditLog.action, "voucher.redeemed"), eq(auditLog.entityId, String(id))));
    expect(entry!.after).toMatchObject({ amountPaise: 1_000_00, redeemPricePaise: 40_999_00 });
    const another = await buy({ amount: 20_000_00 });
    await expect(redeem("VC0100", another, 20_000)).rejects.toThrow(/already been used/);

    const expiredId = await issueVoucher(t.db, t.staff, { purchaseId: await buy(), cardNo: "VC0101" });
    await t.db.update(vouchers).set({ expiresOn: "2020-01-01" }).where(eq(vouchers.id, expiredId));
    await expect(redeem("VC0101", another, 20_000)).rejects.toThrow(/expired/);

    const cancelledId = await issueVoucher(t.db, t.staff, { purchaseId: await buy(), cardNo: "VC0102" });
    await expect(cancelVoucher(t.db, t.staff, cancelledId, "typo")).rejects.toBeInstanceOf(PermissionError);
    await cancelVoucher(t.db, t.admin, cancelledId, "Card number typed wrongly");
    await expect(redeem("VC0102", another, 20_000)).rejects.toThrow(/cancelled/);
  });

  it("refuses a price the bill doesn't support, and phones that earn nothing", async () => {
    await issueVoucher(t.db, t.staff, { purchaseId: await buy(), cardNo: "VC0110" });
    const phone = await buy({ amount: 75_000_00 });
    await expect(redeem("VC0110", phone, 80_000)).rejects.toThrow(/can't be more than ₹76,500/);
    await expect(redeem("VC0110", phone, 7_500)).rejects.toThrow(/No reward slab/);
    await expect(redeem("VC0110", phone, 17_500)).rejects.toThrow(/more than the price you entered/);
    const cheap = await buy({ amount: 9_000_00 });
    await expect(redeem("VC0110", cheap, 9_000)).rejects.toThrow(/No reward slab covers ₹9,000/);
    const [v] = await t.db.select().from(vouchers).where(eq(vouchers.cardNo, "VC0110"));
    expect(v).toMatchObject({ status: "active", amountPaise: null });
  });

  it("is for phones, unless the admin allows any purchase (SPEC §9 Q4)", async () => {
    await issueVoucher(t.db, t.staff, { purchaseId: await buy(), cardNo: "VC0120" });
    const watch = await buy({ amount: 12_000_00, isPhone: false, imei1: null });
    await expect(redeem("VC0120", watch, 12_000)).rejects.toThrow(/phone purchase/);
    const rewards = SETTING_DEFAULTS.rewards;
    await updateSetting(t.db, t.admin, "rewards", { ...rewards, redeemOn: "any" });
    await redeem("VC0120", watch, 12_000);
    await updateSetting(t.db, t.admin, "rewards", rewards);
  });

  it("keeps the amount of a voucher issued before the rule changed", async () => {
    const id = await issueVoucher(t.db, t.staff, { purchaseId: await buy(), cardNo: "VC0130" });
    await t.db.update(vouchers).set({ amountPaise: 750_00 }).where(eq(vouchers.id, id));
    await redeem("VC0130", await buy({ amount: 90_000_00 }), null);
    const [v] = await t.db.select().from(vouchers).where(eq(vouchers.id, id));
    expect(v).toMatchObject({ status: "redeemed", amountPaise: 750_00, redeemPricePaise: null });
  });

  it("can't be used twice even when two people try at the same moment", async () => {
    const earned = await buy({ amount: 45_000_00 });
    await issueVoucher(t.db, t.staff, { purchaseId: earned, cardNo: "VC0200" });
    const a = await buy({ amount: 25_000_00 });
    const b = await buy({ amount: 25_000_00 });
    const results = await Promise.allSettled([
      redeemVoucher(t.db, t.staff, { cardNo: "VC0200", purchaseId: a, pricePaise: 25_000_00 }),
      redeemVoucher(t.db, t.admin, { cardNo: "VC0200", purchaseId: b, pricePaise: 25_000_00 }),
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
