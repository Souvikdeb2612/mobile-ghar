/** The shop's VIP card sheet (SPEC §3.8): cards given out before go-live, put on bills already in the app. Synthetic data only. */
import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays, istDateOf, todayIST } from "@/lib/dates";
import { auditLog, customers, vouchers } from "@/server/db/schema";
import { autoMap } from "@/server/imports/fields";
import { parseImportFile } from "@/server/imports/parse";
import { confirmImport, createImportJob, executeImportJob, getImportJob, runDryRun } from "@/server/imports/run";
import { sameName } from "@/server/imports/vip-cards";
import { createCustomer, setCustomerArchived } from "@/server/services/customers";
import { createPurchase } from "@/server/services/purchases";
import { cancelVoucher, issueVoucher } from "@/server/services/vouchers";
import { customerInput, freshDatabase, purchaseInput, type TestContext } from "../support/db";
import { VIP_FIRST_ROW, vipWorkbook, type VipRow } from "../support/vip-sheet";

let t: TestContext;
beforeAll(async () => {
  t = await freshDatabase();
});
afterAll(() => t.close());

let serial = 0;
/** A customer with bills, each { billNo, date, amount }. */
async function customer(name: string, bills: Array<{ billNo: string; date: string; amount?: number; isPhone?: boolean }>) {
  const n = ++serial;
  const mobile = 9000060000 + n;
  const id = await createCustomer(t.db, t.staff, customerInput({ name, mobile: `+91${mobile}` }));
  const purchaseIds: number[] = [];
  for (const b of bills) {
    const isPhone = b.isPhone ?? true;
    purchaseIds.push(await createPurchase(t.db, t.staff, id, purchaseInput({ billNo: b.billNo, purchaseDate: b.date, amount: b.amount ?? 15_000_00, isPhone, ...(isPhone ? {} : { imei1: null }) })));
  }
  return { id, name, mobile, purchaseIds };
}

/** A customer from Tally bills without a buyer name. */
async function nameless(bills: Parameters<typeof customer>[1]) {
  const c = await customer("Test Nameless", bills);
  await t.db.update(customers).set({ name: null }).where(eq(customers.id, c.id));
  return c;
}
const nameOf = async (id: number) => (await t.db.select().from(customers).where(eq(customers.id, id)))[0]!.name;

const card = (id: string, values: VipRow): VipRow => ({ "Card ID": id, ...values });

/** Uploads, dry-runs and imports the sheet; checks the dry run told the truth. Returns each row's outcome by card number. */
async function importCards(cards: VipRow[]) {
  const id = await createImportJob(t.db, t.admin, { kind: "vip_cards", fileName: "vip.xlsx", data: await vipWorkbook(cards) });
  const uploaded = (await getImportJob(t.db, id))!;
  await runDryRun(t.db, t.admin, id, autoMap("vip_cards", uploaded.headers, {}));
  const dry = (await getImportJob(t.db, id))!;
  await confirmImport(t.db, t.admin, id);
  await executeImportJob(t.db, id);
  const done = (await getImportJob(t.db, id))!;
  expect(done.status).toBe("done");
  expect(done.counts).toEqual(dry.counts);
  expect(done.report!.rows).toEqual(dry.report!.rows);
  const why = Object.fromEntries(done.report!.rows.map((r) => [r.ref, `${r.outcome}: ${r.reasons.join(" ")}`]));
  return { id, job: done, why };
}
const stored = async (...cardNos: string[]) => {
  const rows = await t.db.select().from(vouchers).where(inArray(vouchers.cardNo, cardNos));
  return Object.fromEntries(rows.map((v) => [v.cardNo, v]));
};

describe("reading the VIP card sheet", () => {
  it("picks the card register, matches its columns and leaves out cards still in the box", async () => {
    const data = await vipWorkbook([card("TV-0001", { "Customer Name": "Test One", "Mobile Number": 9000060999, "First Bill No": "T/SIL/1", "Issue Date": "2026-12-03" }), card("TV-0002", { "First Bill No": " " })], 60);
    const sheet = await parseImportFile("vip.xlsx", data, "vip_cards");
    expect(sheet.sheetName).toBe("VIP Customers");
    expect(sheet.rows).toHaveLength(1);
    expect(sheet.meta).toEqual([{ row: VIP_FIRST_ROW }]);
    expect(sheet.unusedCards).toBe(61);
    expect(autoMap("vip_cards", sheet.headers, {})).toEqual({
      cardNo: "Card ID",
      issueDate: "Issue Date",
      name: "Customer Name",
      mobile: "Mobile Number",
      billNo: "First Bill No",
      redeemed: "Redeemed?",
      nextPrice: "Next Phone Price",
      redeemBillNo: "Redeem Bill No",
      redeemDate: "Redeem Date",
    });
  });

  it("compares names loosely, but not by surname alone", () => {
    expect(sameName("TEST  Das", "test das")).toBe(true);
    expect(sameName("Test Kumar Das", "Test Das")).toBe(true);
    expect(sameName("Test Das", "Other Das")).toBe(false);
    expect(sameName("Das", "Test Das")).toBe(false);
    expect(sameName("", "Test Das")).toBe(false);
    expect(sameName(null, "Test Das")).toBe(false);
    expect(sameName(null, null)).toBe(false);
  });
});

describe("importing VIP cards", () => {
  it("puts a card on its bill with its own issue date, and skips it the next time", async () => {
    const c = await customer("Test Asha", [{ billNo: "T/SIL/100", date: "2026-12-03", amount: 899_00, isPhone: false }]);
    const row = card("TV-0100", { "Customer Name": "TEST ASHA", "Mobile Number": c.mobile, "First Bill No": "t/sil/100", "Issue Date": "2026-12-03" });
    const first = await importCards([row]);
    expect(first.job.counts).toEqual({ new: 1, updated: 0, skipped: 0, failed: 0 });
    const v = (await stored("TV-0100"))["TV-0100"]!;
    expect(v).toMatchObject({ customerId: c.id, issuePurchaseId: c.purchaseIds[0], issueBillNo: "T/SIL/100", status: "active", amountPaise: null, expiresOn: "2027-06-03", issuedBy: null });
    expect(istDateOf(v.issuedAt)).toBe("2026-12-03");
    const [entry] = await t.db.select().from(auditLog).where(and(eq(auditLog.action, "voucher.issued"), eq(auditLog.entityId, String(v.id))));
    expect(entry).toMatchObject({ actorId: t.admin.id, customerId: c.id });
    expect(entry!.after).toMatchObject({ cardNo: "TV-0100", importId: first.id, issuedOn: "2026-12-03" });

    const again = await importCards([row]);
    expect(again.job.counts).toEqual({ new: 0, updated: 0, skipped: 1, failed: 0 });
    expect(again.why["TV-0100"]).toBe("skipped: Already in the app.");
  });

  it("puts the card on the phone of a bill with several items", async () => {
    const c = await customer("Test Bina", [
      { billNo: "T/SIL/110", date: "2026-12-04", amount: 60_000_00, isPhone: false },
      { billNo: "T/SIL/110", date: "2026-12-04", amount: 12_000_00 },
    ]);
    await importCards([card("TV-0110", { "Customer Name": "Test Bina", "Mobile Number": c.mobile, "First Bill No": "T/SIL/110", "Issue Date": "2026-12-04" })]);
    expect((await stored("TV-0110"))["TV-0110"]!.issuePurchaseId).toBe(c.purchaseIds[1]);
  });

  it("matches by bill number and name when the mobile number was mistyped", async () => {
    const c = await customer("Test Chitra Roy", [{ billNo: "T/SIL/120", date: "2026-12-04" }]);
    const { why } = await importCards([
      card("TV-0120", { "Customer Name": "Chitra Roy", "Mobile Number": 900006012, "First Bill No": "T/SIL/120", "Issue Date": "2026-12-04" }),
    ]);
    expect(why["TV-0120"]).toMatch(/^new: The mobile number differs/);
    expect((await stored("TV-0120"))["TV-0120"]!.customerId).toBe(c.id);
  });

  it("finds the bill by mobile number, name and date when the card number was typed as the bill number, or none was", async () => {
    const c = await customer("Test Dipa", [{ billNo: "T/SIL/130", date: "2026-12-01" }, { billNo: "T/SIL/131", date: "2026-12-09" }]);
    const d = await customer("Test Esha", [{ billNo: "T/SIL/132", date: "2026-12-02" }]);
    const { why } = await importCards([
      card("TV-0130", { "Customer Name": "Test Dipa", "Mobile Number": c.mobile, "First Bill No": "TV-0130", "Issue Date": "2026-12-01" }),
      card("TV-0132", { "Customer Name": "Test Esha", "Mobile Number": d.mobile, "Issue Date": "2026-12-02" }),
    ]);
    expect(why["TV-0130"]).toBe('new: Bill "TV-0130" isn\'t in the app. Matched to bill T/SIL/130 by mobile number, name and date.');
    expect(why["TV-0132"]).toBe("new: The bill number is missing. Matched to bill T/SIL/132 by mobile number, name and date.");
  });

  it("never guesses when a card could belong to another bill", async () => {
    const two = await customer("Test Farida", [{ billNo: "T/SIL/140", date: "2026-12-05" }, { billNo: "T/SIL/141", date: "2026-12-05" }]);
    // A family sharing a number: only one of their two bills is in the app.
    const family = await customer("Test Gita", [{ billNo: "T/SIL/142", date: "2026-12-05" }]);
    const claimed = await customer("Test Hena", [{ billNo: "T/SIL/143", date: "2026-12-05" }]);
    const renamed = await customer("Test Indra", [{ billNo: "T/SIL/144", date: "2026-12-05" }]);
    const other = await customer("Test Jaya", [{ billNo: "T/SIL/145", date: "2026-12-05" }]);
    const on = { "Issue Date": "2026-12-05" };
    const { why, job } = await importCards([
      card("TV-0140", { ...on, "Customer Name": "Test Farida", "Mobile Number": two.mobile }),
      card("TV-0141", { ...on, "Customer Name": "Test Gita", "Mobile Number": family.mobile, "First Bill No": "T/SIL/777" }),
      card("TV-0142", { ...on, "Customer Name": "Test Gita", "Mobile Number": family.mobile, "First Bill No": "T/SIL/778" }),
      card("TV-0143", { ...on, "Customer Name": "Test Hena", "Mobile Number": claimed.mobile, "First Bill No": "T/SIL/779" }),
      card("TV-0144", { ...on, "Customer Name": "Someone Else", "Mobile Number": 9000069999, "First Bill No": "T/SIL/143" }),
      card("TV-0145", { ...on, "Customer Name": "Brother Indra", "Mobile Number": renamed.mobile }),
      card("TV-0146", { ...on, "Customer Name": "Nobody Known", "Mobile Number": 9000069998, "First Bill No": "T/SIL/145" }),
      card("TV-0147", { "Issue Date": "2026-12-06", "Customer Name": "Test Jaya", "Mobile Number": other.mobile }),
    ]);
    expect(job.counts).toEqual({ new: 0, updated: 0, skipped: 0, failed: 8 });
    expect(why["TV-0140"]).toMatch(/2 bills dated 5 Dec 2026: T\/SIL\/140, T\/SIL\/141/);
    expect(why["TV-0141"]).toMatch(/may be bill T\/SIL\/142, but the sheet has more than one card/);
    expect(why["TV-0142"]).toMatch(/more than one card/);
    expect(why["TV-0143"]).toMatch(/another row has that bill/);
    expect(why["TV-0144"]).toMatch(/belongs to another customer/);
    expect(why["TV-0145"]).toMatch(/the name in the app is different/);
    expect(why["TV-0146"]).toMatch(/belongs to another customer in the app\. No customer has this mobile number/);
    expect(why["TV-0147"]).toMatch(/no bill dated 6 Dec 2026/);
  });

  it("gives a bill one card and a card one bill, in the sheet and in the app", async () => {
    const c = await customer("Test Kabir", [{ billNo: "T/SIL/150", date: "2026-12-07" }, { billNo: "T/SIL/151", date: "2026-12-08" }]);
    const d = await customer("Test Lata", [{ billNo: "T/SIL/152", date: "2026-12-08" }]);
    await issueVoucher(t.db, t.staff, { purchaseId: d.purchaseIds[0]!, cardNo: "TV-0159" });
    const row = (id: string, bill: string, who = c) => card(id, { "Customer Name": who.name, "Mobile Number": who.mobile, "First Bill No": bill, "Issue Date": "2026-12-08" });
    const { why } = await importCards([row("TV-0150", "T/SIL/150"), row("TV-0151", "T/SIL/150"), row("TV-0150", "T/SIL/151"), row("TV-0152", "T/SIL/152", d), row("TV-0159", "T/SIL/151")]);
    expect(why["TV-0151"]).toBe(`failed: Bill T/SIL/150 already has card TV-0150 (row ${VIP_FIRST_ROW}). A bill gives one card.`);
    expect(why["TV-0150"]).toBe(`failed: Card TV-0150 is also on row ${VIP_FIRST_ROW}.`);
    expect(why["TV-0152"]).toMatch(/already has card TV-0159\./);
    expect(why["TV-0159"]).toMatch(/already in the app for another customer, on bill T\/SIL\/152/);

    // Cancelling a wrong card frees it and its bill for the next upload.
    await cancelVoucher(t.db, t.admin, (await stored("TV-0159"))["TV-0159"]!.id, "Wrong card");
    const retry = await importCards([row("TV-0152", "T/SIL/152", d)]);
    expect(retry.job.counts!.new).toBe(1);

    // But uploading the sheet again doesn't bring back a card the admin cancelled.
    await cancelVoucher(t.db, t.admin, (await stored("TV-0152"))["TV-0152"]!.id, "Card lost");
    const again = await importCards([row("TV-0152", "T/SIL/152", d)]);
    expect(again.why["TV-0152"]).toMatch(/^skipped: This card was cancelled in the app/);
  });

  it("brings in a used card with its reward, and fails one without the bill it was used on", async () => {
    const c = await customer("Test Mita", [{ billNo: "T/SIL/160", date: "2026-12-01" }, { billNo: "T/SIL/161", date: "2026-12-10", amount: 48_990_00 }]);
    const d = await customer("Test Nila", [{ billNo: "T/SIL/162", date: "2026-12-02" }]);
    const used = { "Redeemed?": "Yes", "Next Phone Price": 49_990 };
    const { why } = await importCards([
      card("TV-0160", { "Customer Name": "Test Mita", "Mobile Number": c.mobile, "First Bill No": "T/SIL/160", "Issue Date": "2026-12-01", ...used, "Redeem Bill No": "T/SIL/161", "Redeem Date": "2026-12-10" }),
      card("TV-0162", { "Customer Name": "Test Nila", "Mobile Number": d.mobile, "First Bill No": "T/SIL/162", "Issue Date": "2026-12-02", ...used }),
    ]);
    expect(why["TV-0160"]).toBe("new: Marked used on bill T/SIL/161, for ₹1,000.");
    expect(why["TV-0162"]).toMatch(/^failed: .*the bill it was used on is missing/);
    const rows = await stored("TV-0160", "TV-0162");
    expect(rows["TV-0162"]).toBeUndefined();
    expect(rows["TV-0160"]).toMatchObject({ status: "redeemed", amountPaise: 1_000_00, redeemPricePaise: 49_990_00, redeemedPurchaseId: c.purchaseIds[1], redeemedBy: null });
    expect(istDateOf(rows["TV-0160"]!.redeemedAt!)).toBe("2026-12-10");
    const log = await t.db.select().from(auditLog).where(and(eq(auditLog.entity, "voucher"), eq(auditLog.entityId, String(rows["TV-0160"]!.id))));
    expect(log.map((l) => l.action).sort()).toEqual(["voucher.issued", "voucher.redeemed"]);
  });

  it("matches a customer without a name by bill and mobile number, or by mobile number and date, and adds the name", async () => {
    const a = await nameless([{ billNo: "T/SIL/180", date: "2026-12-03" }]);
    const b = await nameless([{ billNo: "T/SIL/181", date: "2026-12-04" }]);
    const c = await nameless([{ billNo: "T/SIL/182", date: "2026-12-05" }]);
    const rows = [
      card("TV-0180", { "Customer Name": "Test Rina", "Mobile Number": a.mobile, "First Bill No": "T/SIL/180", "Issue Date": "2026-12-03" }),
      card("TV-0181", { "Customer Name": "Test Sima", "Mobile Number": b.mobile, "First Bill No": "T/SIL/999", "Issue Date": "2026-12-04" }),
      card("TV-0182", { "Mobile Number": c.mobile, "First Bill No": "T/SIL/182", "Issue Date": "2026-12-05" }),
    ];
    const { id, why, job } = await importCards(rows);
    expect(job.counts).toEqual({ new: 3, updated: 0, skipped: 0, failed: 0 });
    expect(why["TV-0180"]).toBe("new: The customer had no name in the app, so the sheet's name is added.");
    expect(why["TV-0181"]).toBe('new: Bill "T/SIL/999" isn\'t in the app. Matched to bill T/SIL/181 by mobile number and date. The customer had no name in the app, so the sheet\'s name is added.');
    expect(await Promise.all([a, b, c].map((x) => nameOf(x.id)))).toEqual(["Test Rina", "Test Sima", null]);
    const [entry] = await t.db.select().from(auditLog).where(and(eq(auditLog.action, "customer.updated"), eq(auditLog.customerId, a.id)));
    expect(entry).toMatchObject({ actorId: t.admin.id, before: { name: null }, after: { name: "Test Rina", importId: id } });

    // Uploading again with the name now typed in fills it in, for a card already in the app.
    const again = await importCards([{ ...rows[0]!, "Customer Name": "Another Name" }, rows[1]!, { ...rows[2]!, "Customer Name": "Test Tara" }]);
    expect(again.job.counts).toEqual({ new: 0, updated: 1, skipped: 2, failed: 0 });
    expect(again.why["TV-0182"]).toBe("updated: Already in the app. The customer had no name in the app, so the sheet's name is added.");
    expect(await Promise.all([a, b, c].map((x) => nameOf(x.id)))).toEqual(["Test Rina", "Test Sima", "Test Tara"]);
  });

  it("doesn't put a card on a nameless customer's bill when the mobile number is different or two bills fit", async () => {
    const other = await nameless([{ billNo: "T/SIL/185", date: "2026-12-03" }]);
    const two = await nameless([{ billNo: "T/SIL/186", date: "2026-12-04" }, { billNo: "T/SIL/187", date: "2026-12-04" }]);
    const { why } = await importCards([
      card("TV-0185", { "Customer Name": "Test Uma", "Mobile Number": 9000069997, "First Bill No": "T/SIL/185", "Issue Date": "2026-12-03" }),
      card("TV-0186", { "Customer Name": "Test Vina", "Mobile Number": two.mobile, "First Bill No": "T/SIL/998", "Issue Date": "2026-12-04" }),
    ]);
    expect(why["TV-0185"]).toMatch(/^failed: Bill "T\/SIL\/185" has a different mobile number in the app, and no name to check\./);
    expect(why["TV-0186"]).toMatch(/^failed: .*2 bills dated 4 Dec 2026/);
    expect(await nameOf(other.id)).toBeNull();
    expect(await nameOf(two.id)).toBeNull();
  });

  it("explains rows it can't read", async () => {
    const c = await customer("Test Omar", [{ billNo: "T/SIL/170", date: "2026-12-01" }]);
    const gone = await customer("Test Puja", [{ billNo: "T/SIL/171", date: "2026-12-01" }]);
    await setCustomerArchived(t.db, t.admin, gone.id, true);
    const base = { "Customer Name": c.name, "Mobile Number": c.mobile, "First Bill No": "T/SIL/170" };
    const { why } = await importCards([
      card("TV-0170", base),
      card("TV-0171", { ...base, "Issue Date": addDays(todayIST(), 1) }),
      card("TV-0172", { ...base, "Issue Date": "2026-12-01", "Redeemed?": "Maybe" }),
      card("TV-0173", { ...base, "Issue Date": "2026-12-01", "Redeem Bill No": "T/SIL/171" }),
      card("TV-0174", { "Customer Name": gone.name, "Mobile Number": gone.mobile, "First Bill No": "T/SIL/171", "Issue Date": "2026-12-01" }),
    ]);
    expect(why["TV-0170"]).toBe("failed: The issue date is missing.");
    expect(why["TV-0171"]).toBe("failed: The issue date is in the future.");
    expect(why["TV-0172"]).toMatch(/should be Yes or No/);
    expect(why["TV-0173"]).toMatch(/isn't marked as redeemed/);
    expect(why["TV-0174"]).toMatch(/archived/);
  });

  it("is for admins", async () => {
    await expect(createImportJob(t.db, t.staff, { kind: "vip_cards", fileName: "vip.xlsx", data: await vipWorkbook([]) })).rejects.toThrow(/permission/);
  });
});
