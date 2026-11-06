import { count, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLog, customers, emiPlans, purchases } from "@/server/db/schema";
import { PermissionError } from "@/server/errors";
import { createCustomer, setCustomerArchived, updateCustomer } from "@/server/services/customers";
import { closePlan, countEmisDueThisWeek, updatePaidAmount } from "@/server/services/emis";
import { createPurchase } from "@/server/services/purchases";
import { customerInput, freshDatabase, purchaseInput, testImei, type TestContext } from "../support/db";

let t: TestContext;
beforeAll(async () => {
  t = await freshDatabase();
});
afterAll(() => t.close());

describe("customers and purchases", () => {
  it("writes the record and its audit row together", async () => {
    const id = await createCustomer(t.db, t.staff, customerInput({ name: "Ankita Das" }));
    const logs = await t.db.select().from(auditLog).where(eq(auditLog.customerId, id));
    expect(logs.map((l) => l.action)).toEqual(["customer.created"]);
    expect(logs[0]!.actorId).toBe(t.staff.id);
  });

  it("rejects a second customer with the same mobile", async () => {
    const input = customerInput();
    await createCustomer(t.db, t.staff, input);
    await expect(createCustomer(t.db, t.staff, { ...input, name: "Someone else" })).rejects.toThrow(/already belongs/);
  });

  it("keeps an IMEI unique across both slots", async () => {
    const c = await createCustomer(t.db, t.staff, customerInput());
    const imei = testImei();
    await createPurchase(t.db, t.staff, c, purchaseInput({ imei1: imei }));
    await expect(createPurchase(t.db, t.staff, c, purchaseInput({ imei2: imei }))).rejects.toThrow(/already recorded/);
    await expect(createPurchase(t.db, t.staff, c, purchaseInput({ imei1: imei }))).rejects.toThrow(/already recorded/);
  });

  it("saves nothing when part of a sale fails", async () => {
    const c = await createCustomer(t.db, t.staff, customerInput());
    const [before] = await t.db.select({ n: count() }).from(purchases);
    await expect(
      createPurchase(t.db, t.staff, c, purchaseInput({ paymentType: "finance", lenderId: 999_999, emiAmount: 2_000_00, tenureMonths: 6, firstDueDate: "2026-12-01" })),
    ).rejects.toThrow();
    const [after] = await t.db.select({ n: count() }).from(purchases);
    expect(after!.n).toBe(before!.n);
  });

  it("only lets the admin archive or clear an opt-out", async () => {
    const input = customerInput({ optOut: true, optOutReason: "Asked at counter" });
    const id = await createCustomer(t.db, t.staff, input);
    await expect(updateCustomer(t.db, t.staff, id, { ...input, optOut: false })).rejects.toBeInstanceOf(PermissionError);
    await updateCustomer(t.db, t.admin, id, { ...input, optOut: false });
    const [c] = await t.db.select().from(customers).where(eq(customers.id, id));
    expect(c!.optedOutAt).toBeNull();
    await expect(setCustomerArchived(t.db, t.staff, id, true)).rejects.toBeInstanceOf(PermissionError);
    await setCustomerArchived(t.db, t.admin, id, true);
  });
});

describe("EMI plans (SPEC §3.3)", () => {
  async function financeSale(firstDueDate: string, emi = 2_000_00, tenure = 3) {
    const c = await createCustomer(t.db, t.staff, customerInput());
    const p = await createPurchase(
      t.db,
      t.staff,
      c,
      purchaseInput({ paymentType: "finance", lenderId: t.lenderId, emiAmount: emi, tenureMonths: tenure, firstDueDate, paidAmount: 0 }),
    );
    const [plan] = await t.db.select().from(emiPlans).where(eq(emiPlans.purchaseId, p));
    return plan!;
  }

  it("tracks the next due date through month ends and closes when fully paid", async () => {
    const plan = await financeSale("2027-01-31");
    expect(plan.nextDueDate).toBe("2027-01-31");
    await updatePaidAmount(t.db, t.staff, plan.id, 2_000_00);
    let [p] = await t.db.select().from(emiPlans).where(eq(emiPlans.id, plan.id));
    expect(p!.nextDueDate).toBe("2027-02-28");
    await updatePaidAmount(t.db, t.staff, plan.id, 6_000_00);
    [p] = await t.db.select().from(emiPlans).where(eq(emiPlans.id, plan.id));
    expect(p).toMatchObject({ status: "closed", closeReason: "Fully paid", nextDueDate: null });
    await updatePaidAmount(t.db, t.staff, plan.id, 4_000_00); // a correction reopens it
    [p] = await t.db.select().from(emiPlans).where(eq(emiPlans.id, plan.id));
    expect(p).toMatchObject({ status: "active", nextDueDate: "2027-03-31" });
    await expect(updatePaidAmount(t.db, t.staff, plan.id, 7_000_00)).rejects.toThrow(/can't be more/);
  });

  it("only the admin closes a plan by hand", async () => {
    const plan = await financeSale("2027-02-15");
    await expect(closePlan(t.db, t.staff, plan.id, "Returned")).rejects.toBeInstanceOf(PermissionError);
    await closePlan(t.db, t.admin, plan.id, "Phone returned");
  });

  it("counts instalments due in the next 7 days", async () => {
    const before = await countEmisDueThisWeek(t.db, "2027-04-01");
    await financeSale("2027-04-03");
    await financeSale("2027-04-20");
    expect(await countEmisDueThisWeek(t.db, "2027-04-01")).toBe(before + 1);
  });
});

describe("audit log", () => {
  it("can't be edited or deleted", async () => {
    const appendOnly = { cause: { message: expect.stringMatching(/append-only/) } };
    await expect(t.db.execute(sql`update audit_log set action = 'x'`)).rejects.toMatchObject(appendOnly);
    await expect(t.db.execute(sql`delete from audit_log`)).rejects.toMatchObject(appendOnly);
  });
});
