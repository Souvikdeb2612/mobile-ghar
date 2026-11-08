import { asc, count, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLog, brands, customers, emiPlans, importJobs, lenders, purchases } from "@/server/db/schema";
import { autoMap } from "@/server/imports/fields";
import { confirmImport, createImportJob, executeImportJob, getImportJob, runDryRun } from "@/server/imports/run";
import { listFinanceWithoutPlan } from "@/server/services/emis";
import { addEntry, setEntryAliases } from "@/server/services/reference";
import { search } from "@/server/services/search";
import { freshDatabase, type TestContext } from "../support/db";
import { fakeImei, registerWorkbook, type TallyBill } from "../support/tally";

let t: TestContext;
beforeAll(async () => {
  t = await freshDatabase();
});
afterAll(() => t.close());

const imei = Array.from({ length: 12 }, () => fakeImei());
const day = "2026-11-06";
const bills: TallyBill[] = [
  { date: day, billNo: "T/SIL/101", ledger: "Cash", buyer: "Tally Buyer One", address: "ITKHOLA, CACHAR, ASSAM, MOB-9000070001, CASH", gross: 13000, items: [{ name: "Vivo Y19 (4/64GB)", value: 11016.95, imeis: [imei[0]!] }] },
  {
    date: day, billNo: "T/SIL/102", ledger: "BAJAJ FINANCE LIMITED (DEBTOR)", buyer: "Tally Buyer Two",
    address: "MEHERPUR, 788015, CACHAR, ASSAM, Mobile Number: 9000070002, DOB.12/03/1990, BAJAJ FINANCE", gross: 27499,
    items: [{ name: "SM-A176BXXX(A17 5G (6/128GB)", value: 23304.24, imeis: [imei[1]!] }],
  },
  { date: day, billNo: "T/SIL/103", ledger: "TVS FINANCE LTD(DEBTOR)", buyer: "Tally Buyer Three", address: "SILCHAR, Mobile Number : 9000070003, TVS FINANCE", gross: 15999, items: [{ name: "GALAXY M15 (4/128GB)", value: 13558.47, imeis: [imei[2]!] }] },
  { date: day, billNo: "T/SIL/104", ledger: "XYZ CAPITAL (DEBTOR)", buyer: "Tally Buyer Four", address: "SILCHAR, MOB-9000070004", gross: 20000, items: [{ name: "Vivo T4 (8/128GB)", value: 16949.15, imeis: [imei[3]!] }] },
  { date: day, billNo: "T/SIL/105", ledger: "SBI CURRENT A/C", buyer: "Tally Buyer Five", address: "SILCHAR, 9000070005, ONLINE", gross: 20000, items: [{ name: "Vivo Y31 (4+128GB)", value: 16949.15, imeis: [imei[4]!] }] },
  { date: day, billNo: "T/SIL/106", ledger: "(cancelled )" },
  { date: day, billNo: "T/SIL/107", ledger: "Cash", buyer: "Tally Buyer One", address: "ITKHOLA, CACHAR, ASSAM, MOB-9000070001", gross: 22000, items: [{ name: "Vivo T4 (8/128GB)", value: 18644.07, imeis: [imei[5]!] }] },
  { date: day, billNo: "T/SIL/108", ledger: "Cash", buyer: "Tally Buyer Eight", address: "SILCHAR, MOB-9000070008", gross: 20999, items: [{ name: "LAVA AGNI 3 (8/128GB)", value: 17795.76, imeis: [imei[6]!] }] },
  {
    date: day, billNo: "T/SIL/109", ledger: "SBI CURRENT A/C", buyer: "Tally Buyer Nine", address: "SILCHAR, MOB-9000070009, CARD PMT", gross: 40000,
    items: [{ name: "Vivo V40 (8/256GB)", value: 32203.39, imeis: [imei[7]!] }, { name: "VIVO CHARGER 44W", value: 1694.92 }],
  },
  { date: day, billNo: "T/SIL/110", ledger: "TALLY BUYER TEN", buyer: "Tally Buyer Ten", address: "SILCHAR, MOB-9000070010", gross: 9999, items: [{ name: "Vivo Y02 (2/32GB)", value: 8473.73, imeis: [imei[8]!] }] },
  // The shop's own account at a bank that is also a lender stays cash; the lender's ledger is finance.
  { date: day, billNo: "T/SIL/111", ledger: "IDFC FIRST BANK A/C", buyer: "Tally Buyer Eleven", address: "SILCHAR, MOB-9000070011", gross: 15000, items: [{ name: "Vivo Y19 (4/64GB)", value: 12711.86, imeis: [imei[9]!] }] },
  { date: day, billNo: "T/SIL/112", ledger: "IDFC FIRST BANK (DEBTOR)", buyer: "Tally Buyer Twelve", address: "SILCHAR, MOB-9000070012", gross: 25000, items: [{ name: "Vivo T4 (8/128GB)", value: 21186.44, imeis: [imei[10]!] }] },
  { date: day, billNo: "T/SIL/113", ledger: "BAJAJ FINANCE LTD A/C", buyer: "Tally Buyer Thirteen", address: "SILCHAR, MOB-9000070013", gross: 30000, items: [{ name: "Vivo V40 (8/256GB)", value: 25423.73, imeis: [imei[11]!] }] },
];

async function upload(name: string, data: Buffer, kind: "customers" | "emi_payments") {
  const id = await createImportJob(t.db, t.admin, { kind, fileName: name, data });
  const job = await getImportJob(t.db, id);
  await runDryRun(t.db, t.admin, id, autoMap(kind, job!.headers, {}));
  return id;
}
async function importNow(id: number) {
  await confirmImport(t.db, t.admin, id);
  await executeImportJob(t.db, id);
  const [job] = await t.db.select().from(importJobs).where(eq(importJobs.id, id));
  return job!;
}
const purchaseByBill = async (billNo: string) => t.db.select().from(purchases).where(eq(purchases.billNo, billNo)).orderBy(asc(purchases.id));

describe("other names for lenders and brands (Settings)", () => {
  it("are saved and logged, and a name can belong to only one entry", async () => {
    const tvs = await addEntry(t.db, t.admin, "lender", "TVS Credit");
    await setEntryAliases(t.db, t.admin, "lender", tvs, ["TVS Finance", " tvs finance ", "", "TVS Credit"]);
    const [row] = await t.db.select().from(lenders).where(eq(lenders.id, tvs));
    expect(row!.aliases).toEqual(["TVS Finance"]);

    await expect(setEntryAliases(t.db, t.admin, "lender", t.lenderId, ["TVS FINANCE LTD"])).rejects.toThrow(/already another name for TVS Credit/);
    await expect(setEntryAliases(t.db, t.admin, "lender", t.lenderId, ["TVS Credit"])).rejects.toThrow(/already the name of TVS Credit/);
    await expect(addEntry(t.db, t.admin, "lender", "TVS Finance")).rejects.toThrow(/another name for TVS Credit/);
    await expect(addEntry(t.db, t.admin, "lender", "Bajaj Finance Ltd")).rejects.toThrow(/the same as Bajaj Finance/);
    await addEntry(t.db, t.admin, "lender", "IDFC FIRST Bank");
    await expect(setEntryAliases(t.db, t.staff, "lender", tvs, [])).rejects.toThrow();

    const changes = (await t.db.select().from(auditLog).where(eq(auditLog.action, "lender.updated"))).filter((a) => String(a.entityId) === String(tvs));
    expect(changes).toHaveLength(1);
    expect(changes[0]!.after).toMatchObject({ aliases: ["TVS Finance"] });

    await setEntryAliases(t.db, t.admin, "brand", t.brandId, ["SM-", "Galaxy"]);
  });
});

describe("importing a Tally sales register (SPEC §3.8)", () => {
  let firstId = 0;

  it("dry run: reads the register's bills and writes nothing", async () => {
    firstId = await upload("register-nov.xlsx", await registerWorkbook(bills), "customers");
    const job = await getImportJob(t.db, firstId);
    expect(job!.rowCount).toBe(14);
    expect(job!.counts).toEqual({ new: 12, updated: 0, skipped: 1, failed: 1 });
    // How each ledger was read, for the admin to check before importing.
    expect(job!.report!.ledgers).toEqual(
      expect.arrayContaining([
        { ledger: "Cash", reading: "Cash", rows: 3 },
        { ledger: "SBI CURRENT A/C", reading: "Cash (bank, card or UPI)", rows: 3 },
        { ledger: "IDFC FIRST BANK A/C", reading: "Cash (bank, card or UPI)", rows: 1 },
        { ledger: "IDFC FIRST BANK (DEBTOR)", reading: "Finance with IDFC FIRST Bank", rows: 1 },
        { ledger: "BAJAJ FINANCE LTD A/C", reading: "Finance with Bajaj Finance", rows: 1 },
        { ledger: "TVS FINANCE LTD(DEBTOR)", reading: "Finance with TVS Credit", rows: 1 },
        { ledger: "XYZ CAPITAL (DEBTOR)", reading: "Not imported: looks like a finance company that isn't in the lender list", rows: 1 },
        { ledger: "TALLY BUYER TEN", reading: "Cash (another ledger)", rows: 1 },
      ]),
    );
    const rows = job!.report!.rows;
    const byRef = (ref: string) => rows.filter((r) => r.ref === ref);
    expect(byRef("T/SIL/104")[0]).toMatchObject({ outcome: "failed" });
    expect(byRef("T/SIL/104")[0]!.reasons.join(" ")).toMatch(/Ledger "XYZ CAPITAL \(DEBTOR\)" looks like a finance company/);
    expect(byRef("T/SIL/106")[0]).toMatchObject({ outcome: "skipped", reasons: ["Cancelled in Tally."] });
    expect(byRef("T/SIL/108")[0]!.reasons.join(" ")).toMatch(/No brand in the list matches "LAVA AGNI 3/);
    expect(byRef("T/SIL/110")[0]!.reasons.join(" ")).toMatch(/Paid through the ledger "TALLY BUYER TEN"/);
    expect(byRef("T/SIL/102")[0]!.reasons.join(" ")).toMatch(/No EMI details yet/);
    // Row numbers point into the spreadsheet: bill 101 is on row 9, its item on row 10.
    expect(rows.find((r) => r.ref === "T/SIL/104")!.row).toBe(19);
    const [n] = await t.db.select({ n: count() }).from(customers);
    expect(n!.n).toBe(0);
  });

  it("imports customers and purchases, with lenders and brands found by other names", async () => {
    const job = await importNow(firstId);
    expect(job.status).toBe("done");
    expect(job.counts).toEqual({ new: 12, updated: 0, skipped: 1, failed: 1 });
    expect(await t.db.$count(customers)).toBe(10);
    expect(await t.db.$count(purchases)).toBe(12);

    const [bajajSale] = await purchaseByBill("T/SIL/102");
    const [samsung] = await t.db.select().from(brands).where(eq(brands.name, "Samsung"));
    expect(bajajSale).toMatchObject({ paymentType: "finance", lenderId: t.lenderId, brandId: samsung!.id, variant: "6/128", amountPaise: 27_499_00, imei1: imei[1], source: "import" });
    const [buyerTwo] = await t.db.select().from(customers).where(eq(customers.mobile, "+919000070002"));
    expect(buyerTwo).toMatchObject({ name: "Tally Buyer Two", dob: "1990-03-12", address: "MEHERPUR, 788015, CACHAR, ASSAM", importId: firstId });

    const [tvsSale] = await purchaseByBill("T/SIL/103");
    const [tvs] = await t.db.select().from(lenders).where(eq(lenders.name, "TVS Credit"));
    expect(tvsSale).toMatchObject({ paymentType: "finance", lenderId: tvs!.id, brandId: samsung!.id });

    const [bankSale] = await purchaseByBill("T/SIL/105");
    expect(bankSale).toMatchObject({ paymentType: "cash", lenderId: null });
    const [idfc] = await t.db.select().from(lenders).where(eq(lenders.name, "IDFC FIRST Bank"));
    expect((await purchaseByBill("T/SIL/111"))[0]).toMatchObject({ paymentType: "cash", lenderId: null });
    expect((await purchaseByBill("T/SIL/112"))[0]).toMatchObject({ paymentType: "finance", lenderId: idfc!.id });
    expect((await purchaseByBill("T/SIL/113"))[0]).toMatchObject({ paymentType: "finance", lenderId: t.lenderId });

    const [lava] = await purchaseByBill("T/SIL/108");
    expect(lava).toMatchObject({ brandId: null, model: "LAVA AGNI 3 (8/128GB)", isPhone: true });

    const [phone, charger] = await purchaseByBill("T/SIL/109");
    expect(phone).toMatchObject({ isPhone: true, imei1: imei[7] });
    expect(charger).toMatchObject({ isPhone: false, imei1: null, model: "VIVO CHARGER 44W" });
    expect(phone!.amountPaise + charger!.amountPaise).toBe(40_000_00);

    // The repeat customer has both phones on one record.
    const [buyerOne] = await t.db.select().from(customers).where(eq(customers.mobile, "+919000070001"));
    expect(await t.db.$count(purchases, eq(purchases.customerId, buyerOne!.id))).toBe(2);

    const logged = await t.db.select().from(auditLog).where(eq(auditLog.action, "customer.created"));
    expect(logged).toHaveLength(10);
    expect(logged.every((l) => (l.after as Record<string, unknown>).importId === firstId)).toBe(true);
  });

  it("re-importing the same register changes nothing", async () => {
    const job = await importNow(await upload("register-nov-again.xlsx", await registerWorkbook(bills), "customers"));
    expect(job.counts).toEqual({ new: 0, updated: 0, skipped: 13, failed: 1 });
    expect(await t.db.$count(customers)).toBe(10);
    expect(await t.db.$count(purchases)).toBe(12);
  });

  it("finds a bill by the number at its end", async () => {
    const { results } = await search(t.db, "102");
    expect(results).toHaveLength(1);
    expect(results[0]!.matchedOn).toMatch(/^Bill T\/SIL\/102/);
    expect((await search(t.db, "SIL/0102")).results).toHaveLength(0);
    expect((await search(t.db, "SIL/102")).results).toHaveLength(1);
  });

  it("lists finance sales still without EMI details", async () => {
    const list = await listFinanceWithoutPlan(t.db, {});
    expect(list.rows.map((r) => r.billNo).sort()).toEqual(["T/SIL/102", "T/SIL/103", "T/SIL/112", "T/SIL/113"]);
  });
});

describe("importing EMI details for those sales", () => {
  it("adds plans by IMEI or mobile, updates paid amounts, and refuses what doesn't fit", async () => {
    const csv = [
      "IMEI,Mobile,Agreement No,EMI Amount,No of EMIs,First EMI Date,Amount Paid",
      `${imei[1]},,,,,,1000`, // no plan yet and no terms → failed
      `${imei[1]},,LN100,2300,12,06-12-2026,`, // new plan, found by IMEI
      `,9000070003,,4700,12,10-12-2026,4700`, // new plan, found by mobile
      `${imei[0]},,,1000,6,06-12-2026,`, // a cash sale → failed
      `,9000070099,,1000,6,06-12-2026,`, // nobody → failed
      `${imei[1]},,,,,,2300`, // paid amount on the plan made two rows up → updated
      `${imei[2]},,LN100,,,,`, // agreement and IMEI point to different purchases → failed
      `${fakeImei()},9000070003,,1000,6,06-12-2026,`, // an IMEI not in the app: the mobile isn't tried instead → failed
      `${imei[1]},,LN200,,,,`, // the plan already has agreement LN100 → failed
    ].join("\n");
    const id = await upload("emi-details.csv", Buffer.from(csv), "emi_payments");
    const checked = await getImportJob(t.db, id);
    expect(checked!.counts).toEqual({ new: 2, updated: 1, skipped: 0, failed: 6 });
    const failed = checked!.report!.rows.filter((r) => r.outcome === "failed");
    expect(failed.map((r) => r.row)).toEqual([2, 5, 6, 8, 9, 10]);
    expect(failed[0]!.reasons[0]).toMatch(/has no EMI plan yet\. To add one, give the EMI amount, number of EMIs, first EMI date/);
    expect(failed[1]).toMatchObject({ ref: "T/SIL/101" });
    expect(failed[1]!.reasons[0]).toMatch(/was a cash sale/);
    expect(failed[2]!.reasons[0]).toBe("No purchase in the app matches this row's mobile.");
    expect(failed[3]!.reasons[0]).toMatch(/agreement number and the IMEI point to different purchases/);
    expect(failed[4]!.reasons[0]).toBe("No purchase in the app matches this row's IMEI.");
    expect(failed[5]!.reasons[0]).toMatch(/has agreement number LN100, not LN200/);

    const job = await importNow(id);
    expect(job.counts).toEqual({ new: 2, updated: 1, skipped: 0, failed: 6 });
    const [bajajSale] = await purchaseByBill("T/SIL/102");
    const [plan] = await t.db.select().from(emiPlans).where(eq(emiPlans.purchaseId, bajajSale!.id));
    expect(plan).toMatchObject({ agreementNo: "LN100", emiAmountPaise: 2_300_00, tenureMonths: 12, firstDueDate: "2026-12-06", paidAmountPaise: 2_300_00, nextDueDate: "2027-01-06", lenderId: t.lenderId });
    const [tvsSale] = await purchaseByBill("T/SIL/103");
    const [tvsPlan] = await t.db.select().from(emiPlans).where(eq(emiPlans.purchaseId, tvsSale!.id));
    expect(tvsPlan).toMatchObject({ emiAmountPaise: 4_700_00, paidAmountPaise: 4_700_00, nextDueDate: "2027-01-10", status: "active" });
    expect((await listFinanceWithoutPlan(t.db, {})).total).toBe(2);
    expect(await t.db.$count(auditLog, eq(auditLog.action, "emi_plan.created"))).toBe(2);
  });
});
