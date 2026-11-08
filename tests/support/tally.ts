/**
 * A synthetic TallyPrime sales register ("TAX INVOICE Register") laid out like
 * the shop's export: a title block, the header on row 8, then a bill row, item
 * rows and IMEI rows for each bill, and a Grand Total row. Fake data only.
 */
import ExcelJS from "exceljs";
import { luhnCheckDigit } from "@/lib/imei";

export type TallyItem = { name: string; qty?: number; value: number; imeis?: string[] };
export type TallyBill = {
  date: string; // YYYY-MM-DD
  billNo: string;
  ledger: string;
  buyer?: string;
  address?: string;
  gstin?: string;
  narration?: string;
  gross?: number;
  items?: TallyItem[];
};

/** The register's columns, in the export's order (39 of them, A to AM). */
export const REGISTER_HEADER = [
  "Date", "Particulars", "Buyer", "Buyer Address", "Consignee", "Consignee Address", "Voucher No.", "Voucher Ref. No.",
  "GSTIN/UIN", "Sales Tax No.", "Service Tax No.", "PAN No.", "CST No.", "Narration", "Order No. & Date", "Terms of Payment",
  "Other References", "Terms of Delivery", "Delivery Note No. & Date", "Despatch Doc. No", "Despatch Through", "Destination",
  "Place of Receipt by Shipper", "Vessel/Flight No.", "Port of Loading", "Port of Discharge", "Country To", "Shipping No.",
  "Shipping Date", "Port Code", "Quantity", "Alt. Units", "Rate", "Value", "Gross Total", "\u0004 All Items", "Cost of Sales",
  "Gross Profit", "GP %",
];
const COL = Object.fromEntries(REGISTER_HEADER.map((h, i) => [h, i])) as Record<string, number>;

type Out = string | number | Date | null;

/** The register as rows of cells; dates as Date objects (for a workbook) or as YYYY-MM-DD (as the import reads them). */
export function registerRows(bills: TallyBill[], opts: { dates?: "date" | "text"; title?: boolean } = {}): Out[][] {
  const rows: Out[][] = [];
  if (opts.title !== false) {
    for (const t of ["TEST SHOP", "Test Road", "Silchar, Dist- Cachar", "Assam, Pin 788001", "Mobile No.+919000000000", "TAX INVOICE Register", "For 6-Nov-26"]) {
      rows.push([t, t, t]);
    }
  }
  rows.push([...REGISTER_HEADER]);
  const blank = () => REGISTER_HEADER.map((_, i) => (i < 30 ? "" : null)) as Out[];
  let qtyTotal = 0;
  let grossTotal = 0;
  for (const b of bills) {
    const row = blank();
    row[COL["Date"]!] = opts.dates === "text" ? b.date : new Date(`${b.date}T00:00:00Z`);
    row[COL["Particulars"]!] = b.ledger;
    row[COL["Buyer"]!] = b.buyer ?? "";
    row[COL["Buyer Address"]!] = b.address ?? "";
    row[COL["Consignee"]!] = b.ledger;
    row[COL["Voucher No."]!] = b.billNo;
    row[COL["GSTIN/UIN"]!] = b.gstin ?? "";
    row[COL["Narration"]!] = b.narration ?? "";
    const items = b.items ?? [];
    if (items.length) {
      const qty = items.reduce((n, it) => n + (it.qty ?? 1), 0);
      const value = items.reduce((n, it) => n + it.value, 0);
      row[COL["Quantity"]!] = qty;
      row[COL["Value"]!] = value;
      qtyTotal += qty;
    }
    if (b.gross !== undefined) {
      row[COL["Gross Total"]!] = b.gross;
      row[COL["\u0004 All Items"]!] = b.gross;
      grossTotal += b.gross;
    }
    rows.push(row);
    for (const it of items) {
      const itemRow = blank();
      itemRow[COL["Particulars"]!] = it.name;
      itemRow[COL["Quantity"]!] = it.qty ?? 1;
      itemRow[COL["Rate"]!] = it.value / (it.qty ?? 1);
      itemRow[COL["Value"]!] = it.value;
      rows.push(itemRow);
      for (const imei of it.imeis ?? []) {
        const imeiRow = blank();
        imeiRow[COL["Particulars"]!] = imei;
        rows.push(imeiRow);
      }
    }
  }
  const total = blank();
  total[COL["Particulars"]!] = "Grand Total";
  total[COL["Quantity"]!] = qtyTotal;
  total[COL["Gross Total"]!] = grossTotal;
  rows.push(total);
  return rows;
}

/** The register as an .xlsx file, with merged title cells as Tally exports them. */
export async function registerWorkbook(bills: TallyBill[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("TAX INVOICE Register");
  registerRows(bills, { dates: "date" }).forEach((r) => ws.addRow(r));
  for (let r = 1; r <= 7; r++) ws.mergeCells(r, 1, r, 3);
  ws.getColumn(1).numFmt = "d-mmm-yy";
  return Buffer.from(await wb.xlsx.writeBuffer());
}

let imeiSeq = 300_000;
/** A Luhn-valid IMEI in a test range. */
export function fakeImei(): string {
  const body = `35209988${String(imeiSeq++).padStart(6, "0")}`;
  return `${body}${luhnCheckDigit(body)}`;
}
