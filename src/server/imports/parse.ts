/** Reads an uploaded .xlsx or .csv into a header row and data rows. */
import ExcelJS from "exceljs";
import Papa from "papaparse";
import type { Cell } from "@/lib/import-values";
import { UserError } from "../errors";

export const MAX_IMPORT_BYTES = 10 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 50_000;

export type ParsedSheet = { headers: string[]; rows: Cell[][] };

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

function trimRows(rows: Cell[][]): ParsedSheet {
  const nonEmpty = (r: Cell[]) => r.some((c) => c !== null && String(c).trim() !== "");
  const firstIndex = rows.findIndex(nonEmpty);
  if (firstIndex === -1) throw new UserError("The file is empty.");
  const headerRow = rows[firstIndex]!;
  // Column names must be unique for mapping: a second "IMEI" becomes "IMEI (2)".
  const seen = new Map<string, number>();
  const headers = headerRow.map((h, i) => {
    const name = h === null || String(h).trim() === "" ? `Column ${i + 1}` : String(h).trim();
    const n = (seen.get(name) ?? 0) + 1;
    seen.set(name, n);
    return n === 1 ? name : `${name} (${n})`;
  });
  const data = rows.slice(firstIndex + 1).map((r) => headers.map((_, i) => r[i] ?? null));
  // Keep blank rows in place so row numbers match the spreadsheet; drop trailing ones.
  let end = data.length;
  while (end > 0 && !nonEmpty(data[end - 1]!)) end--;
  const result = data.slice(0, end);
  if (result.length > MAX_IMPORT_ROWS) {
    throw new UserError(`The file has ${result.length.toLocaleString("en-IN")} rows. Split it into files of up to ${MAX_IMPORT_ROWS.toLocaleString("en-IN")} rows.`);
  }
  return { headers, rows: result };
}

/** Row number in the spreadsheet for data row i (headers on row 1). */
export const sheetRowNumber = (dataIndex: number) => dataIndex + 2;

export async function parseImportFile(fileName: string, data: Buffer): Promise<ParsedSheet> {
  const kind = fileKind(fileName);
  if (!kind) throw new UserError("Upload an Excel (.xlsx) or CSV (.csv) file.");
  if (data.byteLength > MAX_IMPORT_BYTES) throw new UserError("The file is larger than 10 MB. Split it into smaller files.");

  if (kind === "csv") {
    const text = data.toString("utf8").replace(/^﻿/, "");
    const parsed = Papa.parse<string[]>(text, { skipEmptyLines: false });
    if (parsed.errors.length && parsed.data.length === 0) throw new UserError("The CSV file couldn't be read.");
    return trimRows(parsed.data.map((r) => r.map((c) => (c === "" ? null : c))));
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
  return trimRows(rows);
}
