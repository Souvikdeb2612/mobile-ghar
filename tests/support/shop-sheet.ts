/**
 * A synthetic workbook laid out like the shop's own template: the Tally
 * register, the sales sheet ("ENTRY": title rows, headers on row 6, one sale
 * per row) and the VIP card register ("REWARDS"). Fake data only.
 */
import ExcelJS from "exceljs";
import { registerRows, type TallyBill } from "./tally";

/** The sales sheet's columns that the import reads, plus some it doesn't. */
export const SALES_HEADER = [
  "Bill Number",
  "Purchase Date",
  "VIP Customer ID",
  "Customer Name",
  "Mobile Number",
  "Brand",
  "Phone Model",
  "Colour",
  "Storage / Variant",
  "Sale Type",
  "Finance Company",
  "Selling Price (₹)",
  "Down Payment (₹)",
  "IMEI / Serial",
  "Cost Price (₹)",
  "Monthly EMI (₹)",
  "EMI Tenure (Months)",
  "First EMI Due Date",
  "EMI Reminder Consent",
  "Offers Consent",
  "Advance EMI Count (Manual)",
  "Advance EMI Amount (₹) (Manual)",
] as const;

export type SalesRow = Partial<Record<(typeof SALES_HEADER)[number], string | number | Date | null>>;

const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

export async function shopWorkbook(sales: SalesRow[], register: TallyBill[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const tally = wb.addWorksheet("TAX INVOICE Register");
  registerRows(register, { dates: "date" }).forEach((r) => tally.addRow(r));

  const entry = wb.addWorksheet("ENTRY");
  entry.addRow(["TEST SHOP: customer master entry"]);
  entry.addRow([]);
  entry.addRow(["One row per sale. Fill the EMI columns for finance sales."]);
  entry.addRow([]);
  entry.addRow(["Columns in grey are worked out by the sheet."]);
  entry.mergeCells("A1:V2");
  entry.mergeCells("A3:V3");
  entry.mergeCells("A5:V5");
  entry.addRow([...SALES_HEADER]);
  for (const s of sales) {
    entry.addRow(SALES_HEADER.map((h) => {
      const v = s[h] ?? null;
      return typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? day(v) : v;
    }));
  }

  const rewards = wb.addWorksheet("REWARDS");
  rewards.addRow(["VIP Card ID", "Customer Name", "Mobile Number", "First Phone Price (₹)", "Reward (₹)", "Issued On", "Valid Till"]);
  rewards.addRow(["TV-0001", "Test Sheet One", 9000080001, 24999, 750, day("2026-10-26"), day("2027-04-26")]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}
