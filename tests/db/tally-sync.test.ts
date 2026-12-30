import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/tally/sync/route";
import { todayIST } from "@/lib/dates";
import { auditLog, customers, lenders, purchases, tallyJournals, tallyReceipts, tallySources, tallySupplierVouchers, vouchers } from "@/server/db/schema";
import { journalFinanceReport } from "@/server/services/finance-report";
import { paymentReport } from "@/server/services/payment-report";
import { customerPayments } from "@/server/services/payments";
import { reportFilter } from "@/server/services/reports";
import { salePayments } from "@/server/services/sale-payments";
import { cancelVoucher, issueVoucher, redeemVoucher } from "@/server/services/vouchers";
import { changeKey, pairCompany, setPurchaseStart } from "@/server/tally/sync";
import { freshDatabase, type TestContext } from "../support/db";
import { fakeImei } from "../support/tally";

let t: TestContext;
let token: string;
const company = "Demo";
const start = "2026-11-01";
const invoice = JSON.parse(execFileSync("python3", ["-c",
  "from test_tally import XML, DAY, tally; import json; print(json.dumps(tally.read_sales(tally.collection(XML.encode()), 'Demo', DAY, DAY)[0]))",
], { cwd: "connector", encoding: "utf8" }));
const connectorJournal = JSON.parse(execFileSync("python3", ["-c",
  "from test_tally import JOURNAL, DAY, tally; import json; print(json.dumps(tally.read_journals(tally.collection(JOURNAL.encode()), 'Demo', DAY, DAY)[0]))",
], { cwd: "connector", encoding: "utf8" }));

beforeAll(async () => {
  t = await freshDatabase();
  token = await pairCompany(t.db, t.admin, company, start);
});
afterAll(() => t.close());

function request(key: string, body?: unknown) {
  return new Request("https://example.invalid/api/tally/sync", {
    method: body ? "POST" : "GET", body: JSON.stringify(body),
    headers: { authorization: "Bearer " + key, "content-type": "application/json" },
  });
}
function releaseFile(key: string, part: string) {
  return GET(new Request("https://example.invalid/api/tally/sync?connector=" + encodeURIComponent(part),
    { headers: { authorization: "Bearer " + key } }));
}
async function send(...sales: unknown[]) {
  const response = await POST(request(token, { company, sales }));
  expect(response.status).toBe(200);
  return response.json();
}

describe("Tally connector", () => {
  it("accepts only a complete stock snapshot for the paired company", async () => {
    const stock = [{ name: "Model", group: "Brand", unit: "Nos", qty: 2, value: 12500 }];
    const body = { company, asOf: todayIST(), stock };
    expect((await POST(request(token, { company, stockIssue: "units" }))).status).toBe(200);
    expect((await POST(request(token, { company, stockIssue: "invalid" }))).status).toBe(400);
    expect((await POST(request(token, { ...body, company: "Other" }))).status).toBe(400);
    expect((await POST(request(token, { ...body, stock: [...stock, ...stock] }))).status).toBe(400);
    expect(await (await POST(request(token, body))).json()).toEqual({ items: 1 });
    expect(await (await POST(request(token, body))).json()).toEqual({ items: 1 });
  });
  it("serves only the two release files to paired connectors without caching them", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "mg-update-"));
    const folder = path.join(root, "connector", "download");
    const cwd = vi.spyOn(process, "cwd").mockReturnValue(root);
    try {
      expect((await releaseFile("bad", "manifest")).status).toBe(401);
      expect((await releaseFile(token, "../.env")).status).toBe(400);
      expect((await releaseFile(token, "manifest")).status).toBe(503);
      await mkdir(folder, { recursive: true });
      await writeFile(path.join(folder, "release.json"), '{"version":12}');
      await writeFile(path.join(folder, "MobileGharSync.exe"), Buffer.from([77, 90, 0, 255]));
      const manifest = await releaseFile(token, "manifest");
      expect(await manifest.json()).toEqual({ version: 12 });
      const binary = await releaseFile(token, "binary");
      expect(binary.headers.get("cache-control")).toBe("private, no-store");
      expect(binary.headers.get("content-type")).toBe("application/octet-stream");
      expect([...new Uint8Array(await binary.arrayBuffer())]).toEqual([77, 90, 0, 255]);
    } finally {
      cwd.mockRestore();
      await rm(root, { recursive: true, force: true });
    }
  });

  it("scopes keys, forbids staff pairing, rejects malformed payloads and never stores raw keys", async () => {
    await expect(pairCompany(t.db, t.staff, "Other", start)).rejects.toThrow();
    await expect(pairCompany(t.db, t.admin, "demo", start)).rejects.toThrow();
    expect((await GET(request("bad"))).status).toBe(401);
    expect(await (await GET(request(token))).json()).toMatchObject({ company, startDate: "2026-04-01" });
    expect((await POST(request(token, { company: "Other", sales: [] }))).status).toBe(400);
    expect((await POST(request(token, { company, sales: [{}] }))).status).toBe(400);
    expect((await POST(request(token, { company, sales: [{ ...invoice, date: "2026-03-31" }] }))).status).toBe(400);
    expect(JSON.stringify(await t.db.select().from(tallySources))).not.toContain(token);
    expect(JSON.stringify(await t.db.select().from(auditLog))).not.toContain(token);
  });

  it("reads supplier purchases from an earlier date without saving older sales or journals", async () => {
    const day = "2026-10-31";
    const voucher = { guid: "old-stock", revision: 1, date: day, voucherNo: "P/1", supplierReference: "", supplier: "Test Supplier",
      cancelled: false, gross: 11800, items: [{ name: "Vivo Y19", quantity: 1, rate: 10000, value: 10000, imeis: [fakeImei()] }] };
    const post = async (body: object) => {
      const response = await POST(request(token, { company, ...body }));
      return response.status === 200 ? response.json() : response.status;
    };
    // Older sales and journals are counted, so the connector moves on, even if they couldn't be read.
    expect(await post({ sales: [{ ...invoice, date: day }, { date: day, junk: true }] })).toEqual({ saved: 0, cancelled: 0, review: 0, unchanged: 2 });
    expect(await post({ journals: [{ ...connectorJournal, date: day }] })).toEqual({ saved: 0, cancelled: 0, review: 0, unchanged: 1 });
    expect(await t.db.select().from(tallyReceipts)).toEqual([]);
    expect(await t.db.select().from(tallyJournals)).toEqual([]);
    expect(await t.db.select().from(customers)).toEqual([]);

    expect(await post({ supplierPurchases: [voucher, { ...voucher, guid: "unreadable", supplier: 5 }] }))
      .toEqual({ saved: 1, cancelled: 0, review: 1, unchanged: 0 });
    expect(await t.db.select().from(tallySupplierVouchers)).toMatchObject([{ guid: "old-stock", voucherDate: day, status: "saved" }]);
    // Today's and yesterday's vouchers that can't be read still stop the sync.
    expect(await post({ supplierPurchases: [{ ...voucher, date: todayIST(), supplier: 5 }] })).toBe(400);
    expect(await post({ supplierPurchases: [{ ...voucher, date: "2026-03-31" }] })).toBe(400);
  });

  it("lets admins move the supplier purchase date, but not past the sales date", async () => {
    const [source] = await t.db.select().from(tallySources);
    const id = source!.id;
    expect(source).toMatchObject({ startDate: start, purchaseStartDate: "2026-04-01" });
    await expect(setPurchaseStart(t.db, t.staff, id, "2026-01-01")).rejects.toThrow();
    for (const bad of ["2026-11-02", "1999-12-31", "not a date"]) {
      await expect(setPurchaseStart(t.db, t.admin, id, bad)).rejects.toThrow();
    }
    await setPurchaseStart(t.db, t.admin, id, "2026-01-01");
    expect(await (await GET(request(token))).json()).toMatchObject({ startDate: "2026-01-01" });
    const entries = await t.db.select().from(auditLog).where(eq(auditLog.action, "tally.purchase_start_changed"));
    expect(entries).toMatchObject([{ before: { purchaseStartDate: "2026-04-01" }, after: { purchaseStartDate: "2026-01-01" } }]);
    await setPurchaseStart(t.db, t.admin, id, "2026-04-01");
  });

  it("imports a real connector payload exactly once, applies corrections, ignores stale replays", async () => {
    const results = await Promise.all([send(invoice), send(invoice)]);
    expect(results.map((r) => r.saved).sort()).toEqual([0, 1]);
    expect(await t.db.select().from(purchases)).toMatchObject([{ billNo: "T/101", amountPaise: 1850000, isPhone: true, imei1: "490154203237518" }]);
    expect(await t.db.select().from(customers)).toMatchObject([{ name: "Test Buyer", offersOptIn: false, remindersOptIn: false }]);
    expect(await send({ ...invoice, revision: 12, gross: 19000 })).toMatchObject({ saved: 1 });
    expect(await send(invoice)).toMatchObject({ unchanged: 1 });
    expect(await t.db.select().from(purchases)).toMatchObject([{ amountPaise: 1900000 }]);
    expect(await send({ ...invoice, revision: 13, cancelled: true, items: [], gross: null })).toMatchObject({ cancelled: 1 });
    expect((await t.db.select().from(purchases))[0]?.archivedAt).toBeTruthy();
  });

  it("rolls back bad multi-item bills, retries corrections and preserves local edits", async () => {
    const first = { ...invoice.items[0], imeis: [fakeImei()] };
    const bad = { ...invoice, guid: "two", billNo: "T/2", ledger: "Bajaj Finance", items: [first, { ...first, imeis: ["123456789012340"] }] };
    expect(await send(bad)).toMatchObject({ review: 1 });
    expect(await t.db.select().from(purchases)).toHaveLength(1);
    const fixed = { ...bad, items: [first, { ...first, imeis: [fakeImei()] }], revision: 12 };
    expect(await send(fixed)).toMatchObject({ saved: 1 });
    const rows = await t.db.select().from(purchases).where(eq(purchases.billNo, "T/2"));
    expect(rows).toHaveLength(2);
    expect(rows[0]?.lenderId).toBe(t.lenderId);
    expect(rows[0]!.amountPaise + rows[1]!.amountPaise).toBe(1850000);
    await t.db.update(purchases).set({ colour: "blue" }).where(eq(purchases.id, rows[0]!.id));
    expect(await send({ ...fixed, revision: 13, cancelled: true })).toMatchObject({ review: 1 });
    expect((await t.db.select().from(tallyReceipts).where(eq(tallyReceipts.guid, "two")))[0]?.issue).toMatch(/edited/);
  });

  it("keeps correcting a bill that gave a VIP card, and holds it once a reward was used on it", async () => {
    const bill = { ...invoice, guid: "card-bill", billNo: "T/501", items: [{ ...invoice.items[0], imeis: [fakeImei()] }] };
    const next = { ...bill, guid: "next-bill", billNo: "T/502", gross: 41000, items: [{ ...bill.items[0], imeis: [fakeImei()] }] };
    expect(await send(bill, next)).toMatchObject({ saved: 2 });
    const purchase = async (billNo: string) => (await t.db.select().from(purchases).where(eq(purchases.billNo, billNo)))[0]!;
    const issue = async (guid: string) => (await t.db.select().from(tallyReceipts).where(eq(tallyReceipts.guid, guid)))[0]!;
    const cardId = await issueVoucher(t.db, t.staff, { purchaseId: (await purchase("T/501")).id, cardNo: "TV-0501" });

    // Nearly every bill gives a card, so a card alone doesn't hold a correction.
    expect(await send({ ...bill, revision: 12, gross: 19000 })).toMatchObject({ saved: 1 });
    expect((await purchase("T/501")).amountPaise).toBe(1900000);

    // A cancelled bill waits until its card is cancelled, then goes through on the same revision.
    const cancelled = { ...bill, revision: 13, cancelled: true, items: [], gross: null };
    expect(await send(cancelled)).toMatchObject({ review: 1 });
    expect((await issue("card-bill")).issue).toBe("Cancel VIP card TV-0501 under Rewards. This bill is cancelled in Tally.");
    expect((await purchase("T/501")).archivedAt).toBeNull();
    await cancelVoucher(t.db, t.admin, cardId, "Bill cancelled");
    expect(await send(cancelled)).toMatchObject({ cancelled: 1 });
    expect((await purchase("T/501")).archivedAt).toBeTruthy();

    // The bill a reward was used on decided the reward, so it's held.
    const third = { ...bill, guid: "third-bill", billNo: "T/503", items: [{ ...bill.items[0], imeis: [fakeImei()] }] };
    expect(await send(third)).toMatchObject({ saved: 1 });
    await issueVoucher(t.db, t.staff, { purchaseId: (await purchase("T/503")).id, cardNo: "TV-0503" });
    await t.db.update(vouchers).set({ issuedAt: new Date("2026-11-01T06:30:00Z") }).where(eq(vouchers.cardNo, "TV-0503"));
    await redeemVoucher(t.db, t.staff, { cardNo: "TV-0503", purchaseId: (await purchase("T/502")).id, pricePaise: 41_000_00 });
    expect(await send({ ...next, revision: 12, gross: 9000 })).toMatchObject({ review: 1 });
    expect((await issue("next-bill")).issue).toMatch(/Linked EMI or reward/);
    expect((await purchase("T/502")).amountPaise).toBe(41_000_00);
    // The bill the used card came with can still be corrected, but not cancelled.
    expect(await send({ ...third, revision: 12, gross: 18000 })).toMatchObject({ saved: 1 });
    expect(await send({ ...third, revision: 13, cancelled: true, items: [], gross: null })).toMatchObject({ review: 1 });
    expect((await issue("third-bill")).issue).toMatch(/TV-0503 has already been used/);
  });

  it("revokes immediately and preserves company history across re-pairing", async () => {
    const [source] = await t.db.select().from(tallySources);
    await changeKey(t.db, t.admin, source!.id, true);
    expect((await releaseFile(token, "binary")).status).toBe(401);
    expect((await POST(request(token, { company, sales: [] }))).status).toBe(401);
    token = (await changeKey(t.db, t.admin, source!.id, false))!;
    expect(await send(invoice)).toMatchObject({ unchanged: 1 });
  });

  it("retries a buyer-mobile review on the same revision and saves the bill once", async () => {
    const missingMobile = {
      ...invoice,
      guid: "buyer-mobile-retry",
      billNo: "T/103",
      address: "Ship to only",
      items: [{ ...invoice.items[0], imeis: [fakeImei()] }],
    };
    expect(await send(missingMobile)).toMatchObject({ review: 1 });
    const getReceipt = async () => (await t.db.select().from(tallyReceipts)
      .where(eq(tallyReceipts.guid, missingMobile.guid)))[0];
    expect(await getReceipt()).toMatchObject({ issue: "Check buyer mobile in Tally.", links: [] });

    const corrected = { ...missingMobile, address: "Bill to, MOB-9000070002" };
    expect(await send(corrected)).toMatchObject({ saved: 1 });
    expect(await send(corrected)).toMatchObject({ unchanged: 1 });
    expect(await getReceipt()).toMatchObject({ status: "saved", issue: null });
    const rows = await t.db.select().from(purchases).where(eq(purchases.billNo, corrected.billNo));
    expect(rows).toHaveLength(1);

    // A changed payload at the saved revision still requires reconciliation.
    const conflicting = { ...corrected, gross: 19000 };
    expect(await send(conflicting)).toMatchObject({ review: 1 });
    expect(await send(conflicting)).toMatchObject({ review: 1 });
    expect(await getReceipt()).toMatchObject({ issue: "Conflicting versions. Re-save the invoice in Tally." });
    expect((await t.db.select().from(purchases).where(eq(purchases.billNo, corrected.billNo)))[0])
      .toMatchObject({ amountPaise: 1850000 });
  });

  it("recovers a reviewed customer-ledger bill at the same revision without duplicating it", async () => {
    const pending = {
      ...invoice, guid: "ledger-mobile-retry", billNo: "T/104",
      buyer: "", ledger: "Test Ledger Customer", address: "Camp Road",
      items: [{ ...invoice.items[0], imeis: [fakeImei()] }],
    };
    expect(await send(pending)).toMatchObject({ review: 1 });
    expect((await t.db.select().from(tallyReceipts).where(eq(tallyReceipts.guid, pending.guid)))[0])
      .toMatchObject({ issue: "Check buyer mobile in Tally.", links: [] });

    const withLedger = { ...pending, partyMobile: "9000070003", partyIsDebtor: true };
    expect(await send(withLedger)).toMatchObject({ saved: 1 });
    expect(await send({ ...withLedger, partyMobile: "9000070004" })).toMatchObject({ unchanged: 1 });
    expect(await t.db.select({ mobile: customers.mobile, address: customers.address })
      .from(purchases).innerJoin(customers, eq(purchases.customerId, customers.id))
      .where(eq(purchases.billNo, pending.billNo))).toEqual([{ mobile: "+919000070003", address: "Camp Road" }]);
  });

  it("prefers the voucher mobile and accepts replays from either connector version", async () => {
    const sale = {
      ...invoice, guid: "voucher-mobile-priority", billNo: "T/105",
      buyer: "Voucher Buyer", ledger: "Voucher Buyer", address: "Bill to, MOB-9000070005",
      items: [{ ...invoice.items[0], imeis: [fakeImei()] }],
    };
    expect(await send(sale)).toMatchObject({ saved: 1 });
    expect(await send({ ...sale, partyMobile: "9000070006", partyIsDebtor: true })).toMatchObject({ unchanged: 1 });

    const nextSale = { ...sale, guid: "voucher-mobile-priority-new", billNo: "T/106",
      items: [{ ...invoice.items[0], imeis: [fakeImei()] }] };
    expect(await send({ ...nextSale, partyMobile: "9000070006", partyIsDebtor: true })).toMatchObject({ saved: 1 });
    expect(await send(nextSale)).toMatchObject({ unchanged: 1 });
    expect(await t.db.select({ mobile: customers.mobile }).from(purchases)
      .innerJoin(customers, eq(purchases.customerId, customers.id)).where(eq(purchases.billNo, nextSale.billNo)))
      .toEqual([{ mobile: "+919000070005" }]);
    expect(await t.db.select().from(customers).where(eq(customers.mobile, "+919000070006"))).toHaveLength(0);
  });

  it("recovers a collection ledger without treating a card or UPI account as a lender", async () => {
    const sale = { ...invoice, guid: "collection-ledger", billNo: "T/collection", ledger: "UPI Debtor",
      buyer: "Test Collection", address: "Mobile: 900.007.0191", items: [{ ...invoice.items[0], imeis: [fakeImei()] }] };
    expect(await send(sale)).toMatchObject({ saved: 1 });
    expect(await send(sale)).toMatchObject({ unchanged: 1 });
    expect(await t.db.select().from(purchases).where(eq(purchases.billNo, "T/COLLECTION")))
      .toMatchObject([{ paymentType: "cash", lenderId: null }]);
    const other = { ...sale, guid: "unknown-lender", billNo: "T/unknown", ledger: "New Finance (Debtor)",
      items: [{ ...sale.items[0], imeis: [fakeImei()] }] };
    expect(await send(other)).toMatchObject({ review: 1 });
    expect((await t.db.select().from(tallyReceipts).where(eq(tallyReceipts.guid, other.guid)))[0]?.issue).toContain("lender aliases");
  });

  it("leaves bills in review for payment ledgers, uncertain ownership and invalid ledger mobiles", async () => {
    await t.db.update(lenders).set({ aliases: ["Collection Partner"] }).where(eq(lenders.id, t.lenderId));
    const cases = [
      { ledger: "Cash" },
      { ledger: "Counter Bank A/C" },
      { ledger: "Bajaj Finance" },
      { ledger: "Collection Partner" },
      { ledger: "Unconfirmed Customer", partyIsDebtor: false },
      { ledger: "Another Customer", buyer: "Different Buyer" },
      { ledger: "Invalid Mobile Customer", partyMobile: "+441234567890" },
    ];
    const sales = cases.map((data, i) => ({
      ...invoice, guid: "blocked-ledger-mobile-" + i, billNo: "TL/" + i,
      buyer: "", address: "Camp Road", partyMobile: "9000070007", partyIsDebtor: true,
      items: [{ ...invoice.items[0], imeis: [fakeImei()] }], ...data,
    }));
    expect(await send(...sales)).toMatchObject({ review: sales.length, saved: 0 });
    expect(await t.db.select().from(customers).where(eq(customers.mobile, "+919000070007"))).toHaveLength(0);
  });
});

describe("Tally payment journals", () => {
  async function sendJournals(...journals: unknown[]) {
    const response = await POST(request(token, { company, journals }));
    expect(response.status).toBe(200);
    return response.json();
  }
  const customerSale = (guid: string, ledger: string, mobile: string, extra: object = {}) => ({
    ...invoice, guid, billNo: "MG/" + guid.toUpperCase(), buyer: "", ledger, address: "Camp Road",
    partyMobile: mobile, partyIsDebtor: true, items: [{ ...invoice.items[0], imeis: [fakeImei()] }], ...extra,
  });
  const purchasesByBill = (billNo: string) => t.db.select().from(purchases).where(eq(purchases.billNo, billNo));
  async function paymentsFor(billNo: string) {
    const [p] = await t.db.select().from(purchases).where(eq(purchases.billNo, billNo));
    const rows = await t.db.select().from(purchases).where(eq(purchases.customerId, p!.customerId));
    return customerPayments(t.db, p!.customerId, rows);
  }

  it("shows finance and cash from the journal that settles the customer's ledger", async () => {
    expect(await (await GET(request(token))).json()).toMatchObject({ journalVouchers: true });
    const sale = customerSale("journal-1", "Test Customer", "9000070011");
    expect(await send(sale)).toMatchObject({ saved: 1 });
    expect((await t.db.select().from(tallyReceipts).where(eq(tallyReceipts.guid, sale.guid)))[0]?.partyLedger).toBe("Test Customer");
    // Before the journal arrives: the ledger is known, nothing to split yet.
    expect(await paymentsFor(sale.billNo)).toMatchObject({ journals: [], totals: { financePaise: 0, paidPaise: 0 } });

    const results = await Promise.all([sendJournals(connectorJournal), sendJournals(connectorJournal)]);
    expect(results.map((r) => r.saved).sort()).toEqual([0, 1]);
    const payments = await paymentsFor(sale.billNo);
    expect(payments).toMatchObject({
      ledgers: [{ company, ledger: "Test Customer", shared: false }],
      journals: [{ voucherNo: "J/901", narration: "Test phone 6+128", settledPaise: 3100000, split: true }],
      totals: {
        financePaise: 2400000, paidPaise: 700000, byLender: [{ lenderId: t.lenderId, amountPaise: 2400000 }],
        paidBy: [{ ledger: "Cash", amountPaise: 500000 }, { ledger: "UPI Debtor", amountPaise: 200000 }],
      },
      recordedAsCash: [{ billNo: sale.billNo, lenders: ["Bajaj Finance"] }],
    });
    // The journal's audit entry records the version, not ledger names or the narration.
    const logged = JSON.stringify(await t.db.select().from(auditLog).where(eq(auditLog.entity, "tally_journal")));
    expect(logged).toContain("tally.journal.saved");
    expect(logged).not.toMatch(/Test Customer|Test phone/);
  });

  it("reports lender contributions from settlement journals in the Finance report", async () => {
    const day = connectorJournal.date as string;
    const report = await journalFinanceReport(t.db, reportFilter({ from: day, to: day }, day));
    expect(report.groups).toEqual([{
      lenderId: t.lenderId, lender: "Bajaj Finance", settlements: 1, lenderPaise: 2400000,
      paidPaise: 700000, cashPaise: 500000, upiPaise: 200000, pineLabsPaise: 0,
    }]);
    expect(report.settlements).toMatchObject([{
      voucherNo: "J/901", bill: { billNo: "MG/JOURNAL-1" }, lenderPaise: 2400000, paidPaise: 700000,
      lenders: [{ lenderId: t.lenderId, name: "Bajaj Finance" }],
    }]);
    // The bill is still recorded as cash, so the recorded-finance list stays empty.
    expect((await purchasesByBill("MG/JOURNAL-1"))[0]?.paymentType).toBe("cash");
    expect((await journalFinanceReport(t.db, reportFilter({ from: day, to: day, q: "journal-1" }, day))).settlements).toHaveLength(1);
    expect((await journalFinanceReport(t.db, reportFilter({ from: day, to: day, q: "nobody" }, day))).settlements).toHaveLength(0);
    expect((await journalFinanceReport(t.db, reportFilter({ from: day, to: day, lender: String(t.lenderId + 1000) }, day))).settlements).toHaveLength(0);
  });

  it("applies corrections, holds conflicting versions and drops cancelled journals", async () => {
    const corrected = { ...connectorJournal, revision: 22, entries: [
      { ledger: "Cash", debit: true, amount: 7000 },
      { ledger: "BAJAJ FINANCE LIMITED (DEBTOR)", debit: true, amount: 24000 },
      { ledger: "Test Customer", debit: false, amount: 31000 },
    ] };
    expect(await sendJournals(corrected)).toMatchObject({ saved: 1 });
    expect(await sendJournals(connectorJournal)).toMatchObject({ unchanged: 1 });
    expect((await paymentsFor("MG/JOURNAL-1"))?.totals).toMatchObject({ financePaise: 2400000, paidPaise: 700000, paidBy: [{ ledger: "Cash" }] });

    expect(await sendJournals({ ...corrected, narration: "different copy" })).toMatchObject({ review: 1 });
    expect((await t.db.select().from(tallyJournals))[0]).toMatchObject({ status: "review", issue: /Re-save the journal/ });
    expect(await sendJournals({ ...corrected, revision: 23, cancelled: true, entries: [] })).toMatchObject({ cancelled: 1 });
    expect((await paymentsFor("MG/JOURNAL-1"))?.journals).toEqual([]);

    const unbalanced = { ...connectorJournal, guid: "unbalanced", entries: [
      { ledger: "Cash", debit: true, amount: 100 }, { ledger: "Test Customer", debit: false, amount: 90 },
    ] };
    expect(await sendJournals(unbalanced)).toMatchObject({ review: 1 });
    expect((await t.db.select().from(tallyJournals).where(eq(tallyJournals.guid, "unbalanced")))[0]?.issue).toMatch(/don't match/);
    expect((await POST(request(token, { company, journals: [{ ...connectorJournal, guid: "early", date: "2026-03-31" }] }))).status).toBe(400);
  });

  it("hides a ledger shared by several customers and fills in the ledger for bills synced before it was kept", async () => {
    const first = customerSale("shared-1", "Shared Ledger", "9000070012", { buyer: "First Buyer", address: "MOB-9000070012" });
    const second = customerSale("shared-2", "Shared Ledger", "9000070013", { buyer: "Second Buyer", address: "MOB-9000070013" });
    expect(await send(first, second)).toMatchObject({ saved: 2 });
    expect(await sendJournals({ ...connectorJournal, guid: "shared-journal", entries: [
      { ledger: "Cash", debit: true, amount: 100 }, { ledger: "Shared Ledger", debit: false, amount: 100 },
    ] })).toMatchObject({ saved: 1 });
    expect(await paymentsFor(first.billNo)).toMatchObject({ ledgers: [{ shared: true }], journals: [], recordedAsCash: [] });

    await t.db.update(tallyReceipts).set({ partyLedger: null }).where(eq(tallyReceipts.guid, first.guid));
    expect(await paymentsFor(first.billNo)).toBeNull();
    expect(await send(first)).toMatchObject({ unchanged: 1 });
    expect((await t.db.select().from(tallyReceipts).where(eq(tallyReceipts.guid, first.guid)))[0]?.partyLedger).toBe("Shared Ledger");
  });

  it("reads nothing for bills made out to Cash or a lender", async () => {
    const cash = { ...invoice, guid: "cash-bill", billNo: "MG/CASH-BILL", buyer: "Cash Buyer", address: "MOB-9000070014",
      items: [{ ...invoice.items[0], imeis: [fakeImei()] }] };
    expect(await send(cash)).toMatchObject({ saved: 1 });
    expect(await sendJournals({ ...connectorJournal, guid: "cash-journal", entries: [
      { ledger: "Cash", debit: true, amount: 100 }, { ledger: "Sales", debit: false, amount: 100 },
    ] })).toMatchObject({ saved: 1 });
    expect(await paymentsFor(cash.billNo)).toBeNull();
  });

  it("breaks down Finance report payments and nets reversals in provider totals", async () => {
    const ledger = "Mixed Payment Buyer";
    const lender = "BAJAJ FINANCE LIMITED (DEBTOR)";
    const sale = customerSale("mixed-payment", ledger, "9000070015");
    expect(await send(sale)).toMatchObject({ saved: 1 });
    expect(await sendJournals({ ...connectorJournal, guid: "mixed-settlement", voucherNo: "J/MIXED", entries: [
      { ledger: "Cash", debit: true, amount: 5000 },
      { ledger: "UPI Debtor", debit: true, amount: 2000 },
      { ledger: "PINLAB PAYMENT DEBTOR", debit: true, amount: 1250 },
      { ledger: "Pine Labs Pvt Ltd", debit: true, amount: 250 },
      { ledger: "CARD PAYMENT DEBTOR", debit: true, amount: 750 },
      { ledger: "Discount allowed", debit: true, amount: 100 },
      { ledger: lender, debit: true, amount: 24000 },
      { ledger, debit: false, amount: 33350 },
    ] }, { ...connectorJournal, guid: "mixed-reversal", voucherNo: "J/REVERSAL", entries: [
      { ledger: "Pine Labs", debit: false, amount: 500 },
      { ledger: lender, debit: false, amount: 1000 },
      { ledger, debit: true, amount: 1500 },
    ] })).toMatchObject({ saved: 2 });

    const day = connectorJournal.date as string;
    const report = await journalFinanceReport(t.db, reportFilter({ from: day, to: day, q: ledger }, day));
    expect(report.settlements).toHaveLength(2);
    expect(report.settlements.find((row) => row.voucherNo === "J/MIXED")).toMatchObject({
      cashPaise: 500000, upiPaise: 200000, pineLabsPaise: 150000, paidPaise: 925000, lenderPaise: 2400000,
    });
    expect(report.settlements.find((row) => row.voucherNo === "J/REVERSAL")).toMatchObject({
      cashPaise: 0, upiPaise: 0, pineLabsPaise: -50000, paidPaise: -50000, lenderPaise: -100000,
    });
    expect(report.groups).toMatchObject([{
      lenderId: t.lenderId, settlements: 2, cashPaise: 500000, upiPaise: 200000, pineLabsPaise: 100000,
      paidPaise: 875000, lenderPaise: 2300000,
    }]);
  });

  describe("payments on each sale", () => {
    const LENDER = "BAJAJ FINANCE LIMITED (DEBTOR)";
    const dr = (ledger: string, amount: number) => ({ ledger, debit: true, amount });
    const cr = (ledger: string, amount: number) => ({ ledger, debit: false, amount });
    const journal = (guid: string, entries: object[], extra: object = {}) =>
      ({ ...connectorJournal, guid, voucherNo: "J/" + guid, entries, ...extra });
    async function paymentsByBill(...billNos: string[]) {
      const rows = (await Promise.all(billNos.map(purchasesByBill))).flat();
      const payments = await salePayments(t.db, rows.map((p) => p.id));
      return rows.map((p) => payments.get(p.id));
    }

    it("splits a sale recorded as cash from a journal dated after it, and repeats it on each item of the bill", async () => {
      const ledger = "Split Sale Buyer";
      const sale = customerSale("split-sale", ledger, "9000070021");
      const twoItems = { ...sale, items: [...sale.items, { ...sale.items[0], imeis: [fakeImei()] }] };
      expect(await send(twoItems)).toMatchObject({ saved: 1 });
      expect(await paymentsByBill(sale.billNo)).toMatchObject([{ status: "waiting", billItems: 2 }, { status: "waiting", billItems: 2 }]);

      expect(await sendJournals(journal("split-later", [
        dr("Cash", 1500), dr("UPI Debtor", 1000), dr("Pine Labs", 2000), dr(LENDER, 14000), cr("split  SALE buyer", 18500),
      ], { date: "2026-11-20" }))).toMatchObject({ saved: 1 });
      const expected = {
        status: "split", receiptId: expect.any(Number), billPaise: 1850000, billItems: 2, financePaise: 1400000, cashPaise: 150000, upiPaise: 100000, pineLabsPaise: 200000,
        otherPaise: 0, discountPaise: 0, unsettledPaise: 0, extraPaise: 0, lenders: ["Bajaj Finance"],
      };
      expect(await paymentsByBill(sale.billNo)).toEqual([expected, expected]);
      expect((await purchasesByBill(sale.billNo))[0]?.paymentType).toBe("cash");
    });

    it("reads bills made out to a payment ledger without a journal, and leaves lenders' bills to the recorded type", async () => {
      const direct = (guid: string, ledger: string, mobile: string) => ({
        ...invoice, guid, billNo: "MG/" + guid.toUpperCase(), buyer: "Direct Buyer", ledger, address: "MOB-" + mobile,
        items: [{ ...invoice.items[0], imeis: [fakeImei()] }],
      });
      expect(await send(direct("direct-cash", "Cash", "9000070022"), direct("direct-lender", "Bajaj Finance", "9000070023")))
        .toMatchObject({ saved: 2 });
      expect(await paymentsByBill("MG/DIRECT-CASH", "MG/DIRECT-LENDER")).toMatchObject([
        { status: "split", cashPaise: 1850000, financePaise: 0, billItems: 1 }, { status: "recorded" },
      ]);
    });

    it("keeps a repeat customer's bills apart, and shows nothing when the amounts don't fit", async () => {
      const ledger = "Repeat Sale Buyer";
      const first = customerSale("repeat-1", ledger, "9000070024", { date: "2026-11-08" });
      const second = customerSale("repeat-2", ledger, "9000070024", { date: "2026-11-12", gross: 20000 });
      expect(await send(first, second)).toMatchObject({ saved: 2 });
      expect(await sendJournals(
        journal("repeat-j1", [dr("Cash", 18500), cr(ledger, 18500)], { date: "2026-11-08" }),
        journal("repeat-j2", [dr("UPI Debtor", 5000), cr(ledger, 5000)], { date: "2026-11-12" }),
      )).toMatchObject({ saved: 2 });
      // The part payment could be for either bill until the rest arrives.
      expect(await paymentsByBill(first.billNo, second.billNo)).toMatchObject([{ status: "split", cashPaise: 1850000 }, { status: "unclear" }]);
      expect(await sendJournals(journal("repeat-j3", [dr(LENDER, 15000), cr(ledger, 15000)], { date: "2026-11-14" }))).toMatchObject({ saved: 1 });
      expect(await paymentsByBill(second.billNo)).toMatchObject([{ status: "split", upiPaise: 500000, financePaise: 1500000, cashPaise: 0 }]);
    });

    it("matches a journal to the bill it pays in full, though the same customer has a later bill that day", async () => {
      const ledger = "Same Day Buyer";
      const phone = customerSale("same-day-phone", ledger, "9000070028");
      const small = customerSale("same-day-small", ledger, "9000070028", { gross: 3499 });
      expect(await send(phone)).toMatchObject({ saved: 1 });
      expect(await send(small)).toMatchObject({ saved: 1 });
      // The lender's part and the down payment come to a little more than the bill.
      const finance = [dr("Cash", 4000), dr(LENDER, 14797), cr(ledger, 18797)];
      expect(await sendJournals(journal("same-day-j1", finance))).toMatchObject({ saved: 1 });
      expect(await paymentsByBill(phone.billNo, small.billNo)).toMatchObject([
        { status: "split", financePaise: 1479700, cashPaise: 400000, extraPaise: 29700 }, { status: "waiting" },
      ]);
      const day = connectorJournal.date as string;
      const report = await journalFinanceReport(t.db, reportFilter({ from: day, to: day, q: ledger }, day));
      expect(report.settlements).toMatchObject([{ bill: { billNo: phone.billNo } }]);

      expect(await sendJournals(
        journal("same-day-j2", [dr("UPI Debtor", 3499), cr(ledger, 3499)]),
        journal("same-day-reversal", finance.map((e) => ({ ...e, debit: !e.debit }))),
      )).toMatchObject({ saved: 2 });
      expect(await paymentsByBill(phone.billNo, small.billNo)).toMatchObject([{ status: "waiting" }, { status: "split", upiPaise: 349900 }]);
    });

    it("doesn't split shared ledgers or journals that settle two customers", async () => {
      expect(await paymentsByBill("MG/SHARED-1", "MG/SHARED-2")).toMatchObject([{ status: "unclear" }, { status: "unclear" }]);
      const a = customerSale("pair-a", "Pair Buyer A", "9000070025");
      const b = customerSale("pair-b", "Pair Buyer B", "9000070026");
      expect(await send(a, b)).toMatchObject({ saved: 2 });
      expect(await sendJournals(journal("pair", [dr("Cash", 37000), cr("Pair Buyer A", 18500), cr("Pair Buyer B", 18500)]))).toMatchObject({ saved: 1 });
      expect(await paymentsByBill(a.billNo, b.billNo)).toMatchObject([{ status: "unclear" }, { status: "unclear" }]);
      // Even with only one of them on the page, moving money between two customers' ledgers isn't a payment.
      expect(await sendJournals(journal("pair", [dr("Pair Buyer B", 18500), cr("Pair Buyer A", 18500)], { revision: connectorJournal.revision + 1 })))
        .toMatchObject({ saved: 1 });
      expect(await paymentsByBill(a.billNo)).toMatchObject([{ status: "unclear" }]);
    });

    it("keeps a held bill's payment apart from the customer's other bill", async () => {
      const ledger = "Held Bill Buyer";
      const phone = customerSale("held-phone", ledger, "9000070034", { date: "2026-11-22", gross: 89999 });
      const small = customerSale("held-small", ledger, "9000070034", { date: "2026-11-23", gross: 3499 });
      expect(await send(phone, small)).toMatchObject({ saved: 2 });
      expect(await send({ ...small, narration: "different copy" })).toMatchObject({ review: 1 });
      expect(await sendJournals(
        journal("held-j1", [dr("Cash", 33500), dr(LENDER, 57035), cr(ledger, 90535)], { date: "2026-11-22" }),
        journal("held-j2", [dr("UPI Debtor", 3499), cr(ledger, 3499)], { date: "2026-11-23" }),
      )).toMatchObject({ saved: 2 });
      expect(await paymentsByBill(phone.billNo, small.billNo)).toMatchObject([
        { status: "split", financePaise: 5703500, cashPaise: 3350000, upiPaise: 0, extraPaise: 53600 },
        { status: "split", upiPaise: 349900, cashPaise: 0, extraPaise: 0 },
      ]);
    });

    it("lists each payment method's bills once, with only that method's amount", async () => {
      const names = ["Tabs Buyer Mixed", "Tabs Buyer Machine", "Tabs Buyer Waiting"] as const;
      const mixed = customerSale("tabs-mixed", names[0], "9000070031", { date: "2026-11-21" });
      const twoItems = { ...mixed, items: [...mixed.items, { ...mixed.items[0], imeis: [fakeImei()] }] };
      const machine = customerSale("tabs-card", names[1], "9000070032", { date: "2026-11-22" });
      const waiting = customerSale("tabs-waiting", names[2], "9000070033", { date: "2026-11-22" });
      expect(await send(twoItems, machine, waiting)).toMatchObject({ saved: 3 });
      // Settled after the reported dates: the report goes by the sale's date.
      expect(await sendJournals(
        journal("tabs-j1", [dr("Cash", 3500), dr("UPI Debtor", 1000), dr(LENDER, 14000), cr(names[0], 18500)], { date: "2026-11-25" }),
        journal("tabs-j2", [dr("Pine Labs", 18000), dr("Cash", 500), cr(names[1], 18500)], { date: "2026-11-25" }),
      )).toMatchObject({ saved: 2 });

      const filter = (extra: object = {}) => reportFilter({ from: "2026-11-21", to: "2026-11-22", q: "Tabs Buyer", ...extra }, "2026-11-25");
      const cash = await paymentReport(t.db, filter(), "cash");
      expect(cash).toMatchObject({ totalPaise: 400000, unknownBills: 1, window: { total: 2 }, bills: [
        { billNo: machine.billNo, amountPaise: 50000, billPaise: 1850000, paymentType: "Cash + Pine Labs" },
        { billNo: mixed.billNo, amountPaise: 350000, billPaise: 1850000, paymentType: "Finance · Bajaj Finance" },
      ] });
      expect(cash.bills[1]!.items).toHaveLength(2);
      expect(await paymentReport(t.db, filter(), "upi")).toMatchObject({ totalPaise: 100000, unknownBills: 1, bills: [{ billNo: mixed.billNo }] });
      expect(await paymentReport(t.db, filter(), "pine-labs")).toMatchObject({ totalPaise: 1800000, bills: [{ billNo: machine.billNo, amountPaise: 1800000 }] });
      expect(await paymentReport(t.db, filter({ to: "2026-11-21" }), "pine-labs")).toMatchObject({ totalPaise: 0, unknownBills: 0, bills: [] });
      expect(await paymentReport(t.db, filter({ q: "nobody" }), "cash")).toMatchObject({ totalPaise: 0, unknownBills: 0, bills: [] });
    });

    it("leaves out purchases that didn't come from Tally sync", async () => {
      const [buyer] = await t.db.insert(customers).values({ name: "Counter Buyer", mobile: "+919000070027" }).returning();
      const [typed] = await t.db.insert(purchases).values({ customerId: buyer!.id, purchaseDate: "2026-11-09", amountPaise: 900000,
        isPhone: false, billNo: "TYPED/1", paymentType: "cash" }).returning();
      expect((await salePayments(t.db, [typed!.id])).size).toBe(0);
      expect((await salePayments(t.db, [])).size).toBe(0);
      const typedOnly = await paymentReport(t.db, reportFilter({ from: "2026-11-09", to: "2026-11-09", q: "TYPED/1" }, "2026-11-25"), "cash");
      expect(typedOnly).toMatchObject({ totalPaise: 0, unknownBills: 1, bills: [] });
    });
  });
});
