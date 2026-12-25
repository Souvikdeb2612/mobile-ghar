/** Tally bills without a buyer name, and reading sales from an earlier date (SPEC §3.2, §3.8). Synthetic data only. */
import { eq, isNull } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET, POST } from "@/app/api/tally/sync/route";
import { addDays, todayIST } from "@/lib/dates";
import { auditLog, customers, purchases, tallyJournals, tallyReceipts, tallySources } from "@/server/db/schema";
import { executeImport, MAX_NAMELESS_BILLS } from "@/server/imports/process";
import { createCustomer, fillCustomerName, listCustomers, setCustomerArchived, updateCustomer } from "@/server/services/customers";
import { journalFinanceReport } from "@/server/services/finance-report";
import { reportFilter } from "@/server/services/reports";
import { search } from "@/server/services/search";
import { reviewBills, reviewGroups } from "@/server/tally/review";
import { pairCompany, setPurchaseStart, setSalesStart } from "@/server/tally/sync";
import { customerInput, freshDatabase, type TestContext } from "../support/db";
import { fakeImei } from "../support/tally";

let t: TestContext;
let token: string;
let sourceId: number;
const company = "Demo";
const start = "2026-12-01";

beforeAll(async () => {
  t = await freshDatabase();
  token = await pairCompany(t.db, t.admin, company, start);
  sourceId = (await t.db.select().from(tallySources))[0]!.id;
});
afterAll(() => t.close());

const post = (body: object) => POST(new Request("https://example.invalid/api/tally/sync", {
  method: "POST", body: JSON.stringify({ company, ...body }), headers: { authorization: "Bearer " + token, "content-type": "application/json" },
}));
async function send(...sales: object[]) {
  const response = await post({ sales });
  expect(response.status).toBe(200);
  return response.json();
}
let serial = 0;
/** A bill as the connector sends it: a mobile number in the address, made out to Cash, no buyer. */
function bill(mobile: string, extra: object = {}) {
  const n = ++serial;
  return {
    guid: "bill-" + n, revision: 1, date: start, billNo: "N/" + n, cancelled: false, buyer: "", ledger: "Cash",
    address: mobile ? "Camp Road, MOB-" + mobile : "Camp Road", narration: "", gross: 15000,
    items: [{ name: "Vivo Y19 6GB+128GB", quantity: 1, value: 12712, imeis: [fakeImei()] }], ...extra,
  };
}
const byMobile = async (mobile: string) => (await t.db.select().from(customers).where(eq(customers.mobile, "+91" + mobile)))[0];
const receipt = async (b: { guid: string }) => (await t.db.select().from(tallyReceipts).where(eq(tallyReceipts.guid, b.guid)))[0]!;
const billsOf = async (id: number) => (await t.db.select().from(purchases).where(eq(purchases.customerId, id))).map((p) => p.billNo);

describe("Tally bills without a buyer name", () => {
  it("brings the bill in on a customer without a name, who can be found and filtered", async () => {
    const b = bill("9000080001");
    expect(await send(b)).toMatchObject({ saved: 1, review: 0 });
    const c = (await byMobile("9000080001"))!;
    expect(c).toMatchObject({ name: null, address: "Camp Road", remindersOptIn: false, offersOptIn: false });
    expect(await billsOf(c.id)).toEqual([b.billNo]);
    expect(await send(b)).toMatchObject({ unchanged: 1 });

    expect((await search(t.db, "9000080001")).results).toMatchObject([{ customerId: c.id, name: null }]);
    expect((await search(t.db, b.billNo)).results).toMatchObject([{ customerId: c.id }]);
    const named = await createCustomer(t.db, t.staff, customerInput({ name: "Test Named" }));
    const missing = await listCustomers(t.db, { nameMissing: true });
    expect(missing.rows.map((r) => r.id)).toEqual([c.id]);
    expect((await listCustomers(t.db, {})).rows.map((r) => r.id)).toContain(named);
    // Staff adding the same number are told where to put the name.
    await expect(createCustomer(t.db, t.staff, customerInput({ mobile: c.mobile }))).rejects.toThrow(/without a name/);
  });

  it("puts a bill without a name on the customer who has the number", async () => {
    const id = await createCustomer(t.db, t.staff, customerInput({ name: "Test Owner", mobile: "+919000080002" }));
    const b = bill("9000080002");
    expect(await send(b)).toMatchObject({ saved: 1 });
    expect(await billsOf(id)).toEqual([b.billNo]);
    expect((await byMobile("9000080002"))!.name).toBe("Test Owner");
    // A different name on the number is still held.
    expect(await send(bill("9000080002", { buyer: "Someone Else" }))).toMatchObject({ review: 1 });
  });

  it("clears bills held before names were optional, on the same Tally revision", async () => {
    const b = bill("9000080003");
    // The connector sends a held bill again unchanged, so hold this one for a reason outside the bill, then clear that.
    const blocker = await createCustomer(t.db, t.staff, customerInput({ mobile: "+919000080003" }));
    await setCustomerArchived(t.db, t.admin, blocker, true);
    expect(await send(b)).toMatchObject({ review: 1 });
    await t.db.update(customers).set({ mobile: "+919000080093" }).where(eq(customers.id, blocker));
    await t.db.update(tallyReceipts).set({ issue: "Add buyer name in Tally." }).where(eq(tallyReceipts.guid, b.guid));
    expect(await send(b)).toMatchObject({ saved: 1 });
    expect((await byMobile("9000080003"))!.name).toBeNull();
    expect(await receipt(b)).toMatchObject({ status: "saved", issue: null });
  });

  it("still holds a bill without a mobile number", async () => {
    const b = bill("");
    expect(await send(b)).toMatchObject({ review: 1, saved: 0 });
    expect((await receipt(b)).issue).toBe("Check buyer mobile in Tally.");
  });

  it("takes the name from a corrected bill or a later one, and never replaces a name", async () => {
    const corrected = bill("9000080004");
    await send(corrected);
    expect(await send({ ...corrected, revision: 2, buyer: "Test Corrected" })).toMatchObject({ saved: 1 });
    const c = (await byMobile("9000080004"))!;
    expect(c.name).toBe("Test Corrected");
    expect(await billsOf(c.id)).toHaveLength(1);
    const log = (await t.db.select().from(auditLog).where(eq(auditLog.customerId, c.id))).filter((a) => a.action === "customer.updated");
    expect(log).toMatchObject([{ before: { name: null }, after: { name: "Test Corrected", tallySourceId: sourceId } }]);

    await send(bill("9000080005"));
    expect(await send(bill("9000080005", { buyer: "Test Later" }))).toMatchObject({ saved: 1 });
    expect((await byMobile("9000080005"))!.name).toBe("Test Later");

    expect(await fillCustomerName(t.db, t.admin, c.id, "Another Name", { importId: 1 })).toBe(false);
    expect((await byMobile("9000080004"))!.name).toBe("Test Corrected");
  });

  it("doesn't keep the name when the bill that has it is held", async () => {
    await send(bill("9000080006"));
    const [other] = await t.db.select().from(purchases).limit(1);
    const clash = bill("9000080006", { buyer: "Test Held", items: [{ name: "Vivo Y19 6GB+128GB", quantity: 1, value: 12712, imeis: [other!.imei1!] }] });
    expect(await send(clash)).toMatchObject({ review: 1 });
    expect((await byMobile("9000080006"))!.name).toBeNull();
  });

  it("holds more bills once a number without a name has five, until the name is added", async () => {
    const mobile = "9000080007";
    for (let i = 0; i < MAX_NAMELESS_BILLS; i++) expect(await send(bill(mobile))).toMatchObject({ saved: 1 });
    const sixth = bill(mobile);
    const named = bill(mobile, { buyer: "Test Stranger" });
    expect(await send(sixth, named)).toMatchObject({ review: 2 });
    expect((await receipt(sixth)).issue).toMatch(/already on 5 bills without a name/);
    const c = (await byMobile(mobile))!;
    expect(c.name).toBeNull();
    await updateCustomer(t.db, t.staff, c.id, customerInput({ name: "Test Regular", mobile: c.mobile }));
    expect(await send(sixth)).toMatchObject({ saved: 1 });
    expect(await billsOf(c.id)).toHaveLength(MAX_NAMELESS_BILLS + 1);
  });

  it("takes names from an Excel customer list, which still needs a name on every row", async () => {
    await send(bill("9000080008"));
    const sheet = { headers: ["Name", "Mobile"], rows: [["Test Listed", "9000080008"], ["", "9000080001"]], meta: [{ row: 2 }, { row: 3 }] };
    const done = await executeImport(t.db, t.admin, 1, "customers", sheet, { name: "Name", mobile: "Mobile" });
    expect(done.rows.map((r) => r.outcome)).toEqual(["updated", "failed"]);
    expect(done.rows[1]!.reasons).toEqual(["Customer name is missing."]);
    expect((await byMobile("9000080008"))!.name).toBe("Test Listed");
  });

  it("searches the Finance report when a journal's customer has no name", async () => {
    const b = bill("9000080009", { ledger: "Test Ledger Owner" });
    expect(await send(b)).toMatchObject({ saved: 1 });
    await t.db.update(customers).set({ name: null }).where(eq(customers.mobile, "+919000080009"));
    const journal = { guid: "j-1", revision: 1, date: start, voucherNo: "J/1", cancelled: false, narration: "", entries: [
      { ledger: "BAJAJ FINANCE LIMITED (DEBTOR)", debit: true, amount: 15000 }, { ledger: "Test Ledger Owner", debit: false, amount: 15000 },
    ] };
    expect(await (await post({ journals: [journal] })).json()).toMatchObject({ saved: 1 });
    const find = async (q: string) => (await journalFinanceReport(t.db, reportFilter({ from: start, to: start, q }, start))).settlements;
    expect(await find(b.billNo)).toMatchObject([{ customer: null }]);
    expect(await find("nobody")).toEqual([]);
  });
});

describe("the date sales are read from", () => {
  const day = "2026-11-10";

  it("is moved by admins only, to today or earlier, and takes the supplier purchase date with it", async () => {
    await expect(setSalesStart(t.db, t.staff, sourceId, day)).rejects.toThrow();
    for (const bad of [addDays(todayIST(), 1), "1999-12-31", "not a date"]) {
      await expect(setSalesStart(t.db, t.admin, sourceId, bad)).rejects.toThrow();
    }
    await setPurchaseStart(t.db, t.admin, sourceId, "2026-11-20");
    await setSalesStart(t.db, t.admin, sourceId, day);
    expect((await t.db.select().from(tallySources))[0]).toMatchObject({ startDate: day, purchaseStartDate: day });
    expect(await t.db.select().from(auditLog).where(eq(auditLog.action, "tally.sales_start_changed"))).toMatchObject([
      { before: { startDate: start, purchaseStartDate: "2026-11-20" }, after: { startDate: day, purchaseStartDate: day } },
    ]);
    await setSalesStart(t.db, t.admin, sourceId, start);
    expect((await t.db.select().from(tallySources))[0]).toMatchObject({ startDate: start, purchaseStartDate: day });
  });

  it("brings in older sales and journals after an earlier date is saved, without a new connector", async () => {
    const older = bill("9000080020", { date: day });
    const journal = { guid: "j-old", revision: 1, date: day, voucherNo: "J/2", cancelled: false, narration: "", entries: [
      { ledger: "Cash", debit: true, amount: 100 }, { ledger: "Test Old Ledger", debit: false, amount: 100 },
    ] };
    expect(await send(older)).toEqual({ saved: 0, cancelled: 0, review: 0, unchanged: 1 });
    expect(await (await post({ journals: [journal] })).json()).toMatchObject({ unchanged: 1 });
    expect(await byMobile("9000080020")).toBeUndefined();

    await setSalesStart(t.db, t.admin, sourceId, day);
    expect(await send(older)).toMatchObject({ saved: 1 });
    expect(await (await post({ journals: [journal] })).json()).toMatchObject({ saved: 1 });
    expect(await t.db.select().from(tallyJournals).where(eq(tallyJournals.guid, "j-old"))).toHaveLength(1);

    // A later date stops reading older bills and keeps the ones already saved.
    await setSalesStart(t.db, t.admin, sourceId, start);
    expect(await send({ ...older, revision: 2, gross: 9000 })).toMatchObject({ unchanged: 1 });
    expect((await t.db.select().from(purchases).where(eq(purchases.billNo, older.billNo)))[0]).toMatchObject({ amountPaise: 15_000_00, archivedAt: null });
  });

  it("passes over an unreadable voucher from an older day, but not from today or yesterday", async () => {
    const readable = bill("9000080021");
    expect(await send({ ...bill("9000080022"), gross: "unreadable" }, readable)).toEqual({ saved: 1, cancelled: 0, review: 1, unchanged: 0 });
    expect(await byMobile("9000080022")).toBeUndefined();
    for (const date of [todayIST(), addDays(todayIST(), -1)]) {
      expect((await post({ sales: [{ ...bill("9000080023"), date, gross: "unreadable" }] })).status).toBe(400);
      expect((await post({ journals: [{ date, junk: true }] })).status).toBe(400);
    }
    expect(await (await post({ journals: [{ date: start, junk: true }] })).json()).toMatchObject({ review: 1 });
    const response = await GET(new Request("https://example.invalid/api/tally/sync", { headers: { authorization: "Bearer " + token } }));
    expect(await response.json()).toMatchObject({ company, purchaseVouchers: true, journalVouchers: true });
  });
});

describe("bills to review", () => {
  it("groups held bills by reason and month, from the sales date", async () => {
    await t.db.update(tallyReceipts).set({ status: "saved", issue: null }).where(eq(tallyReceipts.status, "review"));
    await setSalesStart(t.db, t.admin, sourceId, "2026-11-01");
    const nov = [1, 2, 3].map((n) => bill("", { date: "2026-11-0" + n }));
    const dec = bill("");
    const noImei = bill("9000080030", { items: [{ name: "Vivo Y19 6GB+128GB", quantity: 1, value: 12712, imeis: [] }] });
    expect(await send(...nov, dec, noImei)).toMatchObject({ review: 5 });
    const mobile = "Check buyer mobile in Tally.";
    const source = { id: sourceId, startDate: "2026-11-01" };
    expect(await reviewGroups(t.db, source)).toEqual([
      { reason: mobile, total: 4, months: [{ month: "2026-12", n: 1 }, { month: "2026-11", n: 3 }] },
      { reason: "Phone has no readable IMEI. Check batch or description.", total: 1, months: [{ month: "2026-12", n: 1 }] },
    ]);
    expect((await reviewBills(t.db, source, mobile, "2026-11", 1)).map((b) => b.date)).toEqual(["2026-11-03", "2026-11-02", "2026-11-01"]);
    expect(await reviewBills(t.db, source, mobile, "2026-11", 2)).toEqual([]);
    // Bills from before the sales date can't clear any more, so they aren't listed.
    expect((await reviewGroups(t.db, { ...source, startDate: start })).map((g) => g.total)).toEqual([1, 1]);
    expect(await t.db.select().from(customers).where(isNull(customers.name))).not.toEqual([]);
  });
});
