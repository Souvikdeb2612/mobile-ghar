import ExcelJS from "exceljs";
import { count, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { customers, emiPlans, importJobs, purchases } from "@/server/db/schema";
import { parseImportFile } from "@/server/imports/parse";
import { confirmImport, createImportJob, executeImportJob, runDryRun } from "@/server/imports/run";
import { freshDatabase, testImei, type TestContext } from "../support/db";

let t: TestContext;
beforeAll(async () => {
  t = await freshDatabase();
});
afterAll(() => t.close());

const imeiA = testImei();
const imeiB = testImei();
const csv = [
  "Party Name,Mobile No.,Vch No.,Date,Brand,Model,IMEI,Amount,Financer,EMI Amount,No of EMIs,First EMI Date",
  `Rahul Das,90000 11111,MG/1,01-10-2026,Samsung,Galaxy A35,${imeiA},"30,999",Bajaj Finance,2600,12,01-11-2026`,
  `Puja Sen,9000022222,MG/2,2-Oct-26,Vivo,Y28,${imeiB},13999,,,,`,
  `Bad Row,12345,MG/3,03/10/2026,Samsung,M15,352099001761482,12999,,,,`,
  `Dup IMEI,9000033333,MG/4,04/10/2026,Samsung,M15,${imeiB},12999,,,,`,
].join("\n");

const mapping = {
  name: "Party Name",
  mobile: "Mobile No.",
  billNo: "Vch No.",
  purchaseDate: "Date",
  brand: "Brand",
  model: "Model",
  imei1: "IMEI",
  amount: "Amount",
  lender: "Financer",
  emiAmount: "EMI Amount",
  tenureMonths: "No of EMIs",
  firstDueDate: "First EMI Date",
};

async function runFile(name: string, body: string) {
  const id = await createImportJob(t.db, t.admin, { kind: "customers", fileName: name, data: Buffer.from(body) });
  await runDryRun(t.db, t.admin, id, mapping);
  return id;
}

describe("imports (SPEC §3.8)", () => {
  it("dry run reports rows with reasons and writes nothing", async () => {
    const id = await runFile("sales.csv", csv);
    const [job] = await t.db.select().from(importJobs).where(eq(importJobs.id, id));
    expect(job!.counts).toEqual({ new: 2, updated: 0, skipped: 0, failed: 2 });
    const failed = job!.report!.rows.filter((r) => r.outcome === "failed");
    expect(failed.map((r) => r.row)).toEqual([4, 5]);
    expect(failed[0]!.reasons.join(" ")).toMatch(/Mobile "12345"/);
    expect(failed[0]!.reasons.join(" ")).toMatch(/check-digit/);
    expect(failed[1]!.reasons.join(" ")).toMatch(/also on row 3/);
    const [n] = await t.db.select({ n: count() }).from(customers);
    expect(n!.n).toBe(0);
  });

  it("imports, deletes the file, and re-importing doesn't duplicate", async () => {
    const id = await runFile("sales.csv", csv);
    await confirmImport(t.db, t.admin, id);
    await executeImportJob(t.db, id);
    const [job] = await t.db.select().from(importJobs).where(eq(importJobs.id, id));
    expect(job).toMatchObject({ status: "done", fileData: null });
    expect(job!.counts).toEqual({ new: 2, updated: 0, skipped: 0, failed: 2 });
    const [plan] = await t.db.select().from(emiPlans);
    expect(plan).toMatchObject({ emiAmountPaise: 2_600_00, tenureMonths: 12, firstDueDate: "2026-11-01" });

    const again = await runFile("sales-again.csv", csv.replace("Rahul Das", "Rahul Kumar Das"));
    await confirmImport(t.db, t.admin, again);
    await executeImportJob(t.db, again);
    const [job2] = await t.db.select().from(importJobs).where(eq(importJobs.id, again));
    expect(job2!.counts).toEqual({ new: 0, updated: 1, skipped: 1, failed: 2 });
    const [c] = await t.db.select({ n: count() }).from(customers);
    const [p] = await t.db.select({ n: count() }).from(purchases);
    expect([c!.n, p!.n]).toEqual([2, 2]);
  });

  it("updates paid amounts from a payments file", async () => {
    const body = "Bill No,Amount Paid\nMG/1,5200\nMG/404,100\n";
    const id = await createImportJob(t.db, t.admin, { kind: "emi_payments", fileName: "paid.csv", data: Buffer.from(body) });
    await runDryRun(t.db, t.admin, id, { billNo: "Bill No", paidAmount: "Amount Paid" });
    await confirmImport(t.db, t.admin, id);
    await executeImportJob(t.db, id);
    const [job] = await t.db.select().from(importJobs).where(eq(importJobs.id, id));
    expect(job!.counts).toEqual({ new: 0, updated: 1, skipped: 0, failed: 1 });
    const [plan] = await t.db.select().from(emiPlans);
    expect(plan).toMatchObject({ paidAmountPaise: 5_200_00, nextDueDate: "2027-01-01" });
  });

  it("reads Excel files with real dates and numeric IMEIs", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Sales");
    ws.addRow(["Name", "Mobile", "Date", "IMEI"]);
    ws.addRow(["Rahul", 9000011111, new Date(Date.UTC(2026, 9, 1)), 352099001761481]);
    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    const sheet = await parseImportFile("sales.xlsx", buffer);
    expect(sheet.headers).toEqual(["Name", "Mobile", "Date", "IMEI"]);
    expect(sheet.rows[0]).toEqual(["Rahul", 9000011111, "2026-10-01", 352099001761481]);
  });
});

describe("imports and changes made while they run", () => {
  it("doesn't reopen a plan the admin closed", async () => {
    const { closePlan } = await import("@/server/services/emis");
    const [plan] = await t.db.select().from(emiPlans);
    await closePlan(t.db, t.admin, plan!.id, "Foreclosed");
    const id = await createImportJob(t.db, t.admin, { kind: "emi_payments", fileName: "paid2.csv", data: Buffer.from("Bill No,Amount Paid\nMG/1,7800\n") });
    await runDryRun(t.db, t.admin, id, { billNo: "Bill No", paidAmount: "Amount Paid" });
    await confirmImport(t.db, t.admin, id);
    await executeImportJob(t.db, id);
    const [after] = await t.db.select().from(emiPlans).where(eq(emiPlans.id, plan!.id));
    expect(after).toMatchObject({ status: "closed", closeReason: "Foreclosed", paidAmountPaise: 7_800_00 });
  });

  it("gives repeated column names their own names", async () => {
    const sheet = await parseImportFile("dup.csv", Buffer.from("Name,IMEI,IMEI\nA,1,2\n"));
    expect(sheet.headers).toEqual(["Name", "IMEI", "IMEI (2)"]);
  });
});
