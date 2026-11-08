/**
 * Reads an uploaded .xlsx or .csv into a header row and data rows. A
 * TallyPrime sales register is recognised and turned into one row per item
 * (./tally.ts); anything else is read as a plain table.
 */
import ExcelJS from "exceljs";
import Papa from "papaparse";
import type { Cell } from "@/lib/import-values";
import { UserError } from "../errors";
import type { ImportKind } from "./fields";
import type { ParsedSheet } from "./sheet";
import { flattenTallySalesRegister, isTallySalesRegister, missingTallyColumns } from "./tally";

export type { ParsedSheet, RowMeta, SheetFormat } from "./sheet";

export const MAX_IMPORT_BYTES = 10 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 50_000;

export function fileKind(fileName: string): "xlsx" | "csv" | null {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".xlsx")) return "xlsx";
  if (lower.endsWith(".csv")) return "csv";
  return null;
}

function excelCell(value: ExcelJS.CellValue): Cell {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
  if (value instanceof Date) {
    // Excel dates have no time zone; ExcelJS gives them as UTC midnight.
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === "object") {
    if ("richText" in value) return value.richText.map((r) => r.text).join("");
    if ("result" in value) return excelCell(value.result as ExcelJS.CellValue);
    if ("text" in value && typeof value.text === "string") return value.text;
    if ("error" in value) return null;
  }
  return String(value);
}

const filled = (r: Cell[]) => r.filter((c) => c !== null && String(c).trim() !== "");

function tooManyRows(n: number): never {
  throw new UserError(`The file has ${n.toLocaleString("en-IN")} rows. Split it into files of up to ${MAX_IMPORT_ROWS.toLocaleString("en-IN")} rows.`);
}

/**
 * The header row: the first row with at least two different values. Title
 * rows above it (a company name across merged cells, say) are skipped.
 */
function headerIndex(rows: Cell[][]): number {
  const first = rows.findIndex((r) => filled(r).length > 0);
  if (first === -1) return -1;
  for (let i = first; i < Math.min(rows.length, first + 30); i++) {
    if (new Set(filled(rows[i] ?? []).map((c) => String(c).trim())).size >= 2) return i;
  }
  return first;
}

function readTable(rows: Cell[][]): ParsedSheet {
  const h = headerIndex(rows);
  if (h === -1) throw new UserError("The file is empty.");
  // Column names must be unique for mapping: a second "IMEI" becomes "IMEI (2)".
  const seen = new Map<string, number>();
  const headers = rows[h]!.map((c, i) => {
    const name = c === null || String(c).trim() === "" ? `Column ${i + 1}` : String(c).trim();
    const n = (seen.get(name) ?? 0) + 1;
    seen.set(name, n);
    return n === 1 ? name : `${name} (${n})`;
  });
  const data = rows.slice(h + 1).map((r) => headers.map((_, i) => r[i] ?? null));
  // Keep blank rows in place so row numbers match the spreadsheet; drop trailing ones.
  let end = data.length;
  while (end > 0 && filled(data[end - 1]!).length === 0) end--;
  const result = data.slice(0, end);
  if (result.length > MAX_IMPORT_ROWS) tooManyRows(result.length);
  return { headers, rows: result, meta: result.map((_, i) => ({ row: h + 2 + i })), format: "table" };
}

async function readGrid(kind: "xlsx" | "csv", data: Buffer): Promise<Cell[][]> {
  if (kind === "csv") {
    const text = data.toString("utf8").replace(/^﻿/, "");
    const parsed = Papa.parse<string[]>(text, { skipEmptyLines: false });
    if (parsed.errors.length && parsed.data.length === 0) throw new UserError("The CSV file couldn't be read.");
    return parsed.data.map((r) => r.map((c) => (c === "" ? null : c)));
  }
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(data as unknown as ArrayBuffer);
  } catch {
    throw new UserError("The Excel file couldn't be read. Save it as .xlsx and try again.");
  }
  const sheet = workbook.worksheets.find((w) => w.rowCount > 0);
  if (!sheet) throw new UserError("The Excel file has no data.");
  const rows: Cell[][] = [];
  sheet.eachRow({ includeEmpty: true }, (row, rowNumber) => {
    const values = row.values as ExcelJS.CellValue[]; // 1-based
    rows[rowNumber - 1] = values.slice(1).map(excelCell);
  });
  for (let i = 0; i < rows.length; i++) rows[i] ??= [];
  return rows;
}

/** Reads a file for an import of the given kind; only customer imports read Tally registers. */
export async function parseImportFile(fileName: string, data: Buffer, kind: ImportKind = "customers"): Promise<ParsedSheet> {
  const type = fileKind(fileName);
  if (!type) throw new UserError("Upload an Excel (.xlsx) or CSV (.csv) file.");
  if (data.byteLength > MAX_IMPORT_BYTES) throw new UserError("The file is larger than 10 MB. Split it into smaller files.");
  const grid = await readGrid(type, data);
  if (grid.every((r) => filled(r).length === 0)) throw new UserError("The file is empty.");

  if (kind === "customers" && isTallySalesRegister(grid)) {
    const missing = missingTallyColumns(grid);
    if (missing.length) {
      throw new UserError(`This Tally register has no ${missing.join(" or ")} column. In Tally, show ${missing.length > 1 ? "them" : "it"} and export the register again.`);
    }
    const register = flattenTallySalesRegister(grid);
    const billsToImport = register.meta.some((m) => !m.skip);
    if (billsToImport && register.summary?.itemLines === 0) {
      throw new UserError("This Tally register has no item lines, so phones and IMEIs can't be read. In Tally, show item details and batch (IMEI) numbers, then export the register again.");
    }
    if (register.rows.length > MAX_IMPORT_ROWS) tooManyRows(register.rows.length);
    return register;
  }
  return readTable(grid);
}
