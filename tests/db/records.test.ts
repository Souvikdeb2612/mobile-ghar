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

  it("records consent to EMI reminders with when and how, and an old form can't undo it", async () => {
    const input = customerInput({ remindersOptIn: true, remindersOptInSource: "Signed at counter" });
    const id = await createCustomer(t.db, t.staff, input);
    const read = async () => (await t.db.select().from(customers).where(eq(customers.id, id)))[0]!;
    const created = await read();
    expect(created).toMatchObject({ remindersOptIn: true, remindersOptInSource: "Signed at counter" });
    expect(created.remindersOptInAt).toBeInstanceOf(Date);
    const [log] = await t.db.select().from(auditLog).where(eq(auditLog.customerId, id));
    expect(log!.after).toMatchObject({ remindersOptIn: true, remindersOptInSource: "Signed at counter" });

    // A form opened before the consent was recorded, with the box unticked, leaves it alone.
    await updateCustomer(t.db, t.staff, id, { ...input, remindersOptIn: false, baselineRemindersOptIn: "0", notes: "Saved from an old form" });
    expect(await read()).toMatchObject({ remindersOptIn: true, notes: "Saved from an old form" });

    // Unticking the box withdraws it, and records when, so an import can't add it back.
    await updateCustomer(t.db, t.staff, id, { ...input, remindersOptIn: false, baselineRemindersOptIn: "1" });
    const withdrawn = await read();
    expect(withdrawn).toMatchObject({ remindersOptIn: false, remindersOptInAt: null, remindersOptInSource: null });
    expect(withdrawn.remindersWithdrawnAt).toBeInstanceOf(Date);

    // Ticking it again on the form records it again.
    await updateCustomer(t.db, t.staff, id, { ...input, baselineRemindersOptIn: "0" });
    expect(await read()).toMatchObject({ remindersOptIn: true, remindersWithdrawnAt: null });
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

describe("fixes from review", () => {
  it("saving an old edit form keeps an opt-out that arrived meanwhile", async () => {
    const input = customerInput({ name: "Stale Form" });
    const id = await createCustomer(t.db, t.staff, input);
    await t.db.update(customers).set({ optedOutAt: new Date(), optOutReason: 'Replied "STOP" on WhatsApp' }).where(eq(customers.id, id));
    await updateCustomer(t.db, t.admin, id, { ...input, address: "New address", optOut: false, baselineOptOut: "0", baselineOffersOptIn: "0" });
    const [c] = await t.db.select().from(customers).where(eq(customers.id, id));
    expect(c!.optedOutAt).not.toBeNull();
    expect(c!.address).toBe("New address");
  });

  it("editing a purchase never puts back an old paid amount", async () => {
    const { updatePurchase } = await import("@/server/services/purchases");
    const c = await createCustomer(t.db, t.staff, customerInput());
    const input = purchaseInput({ paymentType: "finance", lenderId: t.lenderId, emiAmount: 2_000_00, tenureMonths: 6, firstDueDate: "2027-01-10", paidAmount: 0 });
    const p = await createPurchase(t.db, t.staff, c, input);
    const [plan] = await t.db.select().from(emiPlans).where(eq(emiPlans.purchaseId, p));
    await updatePaidAmount(t.db, t.staff, plan!.id, 4_000_00);
    await updatePurchase(t.db, t.staff, p, { ...input, colour: "Green", paidAmount: 0 });
    const [after] = await t.db.select().from(emiPlans).where(eq(emiPlans.id, plan!.id));
    expect(after!.paidAmountPaise).toBe(4_000_00);
  });

  it("a corrected bill number carries over to the voucher it earned", async () => {
    const { updatePurchase } = await import("@/server/services/purchases");
    const { issueVoucher } = await import("@/server/services/vouchers");
    const { vouchers } = await import("@/server/db/schema");
    const c = await createCustomer(t.db, t.staff, customerInput());
    const input = purchaseInput({ billNo: "MG/1O2", amount: 45_000_00 });
    const p = await createPurchase(t.db, t.staff, c, input);
    const id = await issueVoucher(t.db, t.staff, { purchaseId: p, cardNo: "VCFIX01" });
    await updatePurchase(t.db, t.staff, p, { ...input, billNo: "MG/102" });
    const [v] = await t.db.select().from(vouchers).where(eq(vouchers.id, id));
    expect(v!.issueBillNo).toBe("MG/102");
  });
});

it("only grants explicit billing permission for the same mobile and respects withdrawal", async () => {
  const id = await createCustomer(t.db,t.staff,customerInput());
  const read = async () => (await t.db.select().from(customers).where(eq(customers.id,id)))[0]!;
  const mobile = (await read()).mobile;
  await createPurchase(t.db,t.staff,id,purchaseInput(),"mismatch");
  expect((await read()).offersOptIn).toBe(false);
  await createPurchase(t.db,t.staff,id,purchaseInput(),mobile);
  expect((await read()).offersOptIn).toBe(true);
  await t.db.update(customers).set({offersOptIn:false,offersWithdrawnAt:new Date()}).where(eq(customers.id,id));
  await createPurchase(t.db,t.staff,id,purchaseInput(),mobile);
  expect((await read()).offersOptIn).toBe(false);
});
