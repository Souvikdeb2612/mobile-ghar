/**
 * Reads an uploaded .xlsx or .csv into a header row and data rows. A
 * TallyPrime sales register is recognised and turned into one row per item
 * (./tally.ts); anything else is read as a plain table. A workbook can have
 * several sheets (the client's has the Tally register, the shop's sales sheet
 * and its VIP card register): a new upload reads the one that best fits the
 * import, and the admin can choose another.
 */
import ExcelJS from "exceljs";
import Papa from "papaparse";
import type { Cell } from "@/lib/import-values";
import { UserError } from "../errors";
import { autoMap, GIVEN_OUT_FIELDS, type ImportKind } from "./fields";
import type { ParsedSheet } from "./sheet";
import { flattenTallySalesRegister, isTallySalesRegister, missingTallyColumns } from "./tally";

export type { ParsedSheet, RowMeta, SheetFormat } from "./sheet";

/** A file as read: the sheet's rows, which sheet it is, and the sheets the file has. */
export type ParsedFile = ParsedSheet & {
  /** The sheet read; null for a CSV file. */
  sheetName: string | null;
  /** The workbook's sheets with data, in order; empty for a CSV file. */
  sheetNames: string[];
};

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

/** Column names must be unique for mapping: a second "IMEI" becomes "IMEI (2)". */
function headerNames(row: Cell[]): string[] {
  const seen = new Map<string, number>();
  return row.map((c, i) => {
    const name = c === null || String(c).trim() === "" ? `Column ${i + 1}` : String(c).trim();
    const n = (seen.get(name) ?? 0) + 1;
    seen.set(name, n);
    return n === 1 ? name : `${name} (${n})`;
  });
}

function readTable(rows: Cell[][]): ParsedSheet {
  const h = headerIndex(rows);
  if (h === -1) throw new UserError("The file is empty.");
  const headers = headerNames(rows[h]!);
  const data = rows.slice(h + 1).map((r) => headers.map((_, i) => r[i] ?? null));
  // Keep blank rows in place so row numbers match the spreadsheet; drop trailing ones.
  let end = data.length;
  while (end > 0 && filled(data[end - 1]!).length === 0) end--;
  const result = data.slice(0, end);
  if (result.length > MAX_IMPORT_ROWS) tooManyRows(result.length);
  return { headers, rows: result, meta: result.map((_, i) => ({ row: h + 2 + i })), format: "table" };
}

/**
 * The VIP card sheet lists every pre-printed card, thousands of them still in
 * the box with only a number and a status formula. Those rows are left out, so
 * the import is about the cards given out.
 */
function leaveOutUnusedCards(sheet: ParsedSheet): ParsedSheet {
  const mapping = autoMap("vip_cards", sheet.headers, {});
  const columns = GIVEN_OUT_FIELDS.flatMap((k) => (mapping[k] ? [sheet.headers.indexOf(mapping[k])] : []));
  if (columns.length === 0) return sheet;
  const given = sheet.rows.map((r) => columns.some((c) => filled([r[c] ?? null]).length > 0));
  return {
    ...sheet,
    rows: sheet.rows.filter((_, i) => given[i]),
    meta: sheet.meta.filter((_, i) => given[i]),
    unusedCards: sheet.rows.filter((r, i) => !given[i] && filled(r).length > 0).length,
  };
}

type Grid = { name: string | null; rows: Cell[][] };

/** The sheets with data, in order: visible ones, or hidden ones if no visible sheet has any. A CSV file is one sheet with no name. */
async function readGrids(kind: "xlsx" | "csv", data: Buffer): Promise<Grid[]> {
  if (kind === "csv") {
    const text = data.toString("utf8").replace(/^\uFEFF/, "");
    const parsed = Papa.parse<string[]>(text, { skipEmptyLines: false });
    if (parsed.errors.length && parsed.data.length === 0) throw new UserError("The CSV file couldn't be read.");
    return [{ name: null, rows: parsed.data.map((r) => r.map((c) => (c === "" ? null : c))) }];
  }
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(data as unknown as ArrayBuffer);
  } catch {
    throw new UserError("The Excel file couldn't be read. Save it as .xlsx and try again.");
  }
  const grids: Array<Grid & { visible: boolean }> = [];
  for (const sheet of workbook.worksheets) {
    if (sheet.rowCount === 0) continue;
    const rows: Cell[][] = [];
    sheet.eachRow({ includeEmpty: true }, (row, rowNumber) => {
      const values = row.values as ExcelJS.CellValue[]; // 1-based
      // Array.from also visits the holes ExcelJS leaves for empty cells; map would keep them.
      rows[rowNumber - 1] = Array.from(values.slice(1), excelCell);
    });
    for (let i = 0; i < rows.length; i++) rows[i] ??= [];
    if (rows.every((r) => filled(r).length === 0)) continue;
    grids.push({ name: sheet.name, rows, visible: sheet.state === "visible" });
  }
  const visible = grids.filter((g) => g.visible);
  const result = (visible.length ? visible : grids).map(({ name, rows }) => ({ name, rows }));
  if (result.length === 0) throw new UserError("The Excel file has no data.");
  return result;
}

/** How well a sheet fits the import: a Tally register for customers, else the number of columns recognised. */
function fit(kind: ImportKind, grid: Grid): number {
  if (kind === "customers" && isTallySalesRegister(grid.rows)) return Number.MAX_SAFE_INTEGER;
  const h = headerIndex(grid.rows);
  return h === -1 ? -1 : Object.keys(autoMap(kind, headerNames(grid.rows[h]!), {})).length;
}

function readSheet(grid: Grid, kind: ImportKind): ParsedSheet {
  const rows = grid.rows;
  if (rows.every((r) => filled(r).length === 0)) throw new UserError("The file is empty.");
  if (kind === "customers" && isTallySalesRegister(rows)) {
    const missing = missingTallyColumns(rows);
    if (missing.length) {
      throw new UserError(`This Tally register has no ${missing.join(" or ")} column. In Tally, show ${missing.length > 1 ? "them" : "it"} and export the register again.`);
    }
    const register = flattenTallySalesRegister(rows);
    const billsToImport = register.meta.some((m) => !m.skip);
    if (billsToImport && register.summary?.itemLines === 0) {
      throw new UserError("This Tally register has no item lines, so phones and IMEIs can't be read. In Tally, show item details and batch (IMEI) numbers, then export the register again.");
    }
    if (register.rows.length > MAX_IMPORT_ROWS) tooManyRows(register.rows.length);
    return register;
  }
  const table = readTable(rows);
  return kind === "vip_cards" ? leaveOutUnusedCards(table) : table;
}

/**
 * Which sheet to read: the best fit, for a new upload, or the one stored on
 * the import. A stored null is the first sheet with data: a CSV file, or an
 * import uploaded before sheets could be chosen.
 */
export type SheetChoice = "best" | { name: string | null };

/** Reads a file for an import of the given kind; only customer imports read Tally registers. */
export async function parseImportFile(fileName: string, data: Buffer, kind: ImportKind = "customers", sheet: SheetChoice = "best"): Promise<ParsedFile> {
  const type = fileKind(fileName);
  if (!type) throw new UserError("Upload an Excel (.xlsx) or CSV (.csv) file.");
  if (data.byteLength > MAX_IMPORT_BYTES) throw new UserError("The file is larger than 10 MB. Split it into smaller files.");
  const grids = await readGrids(type, data);
  const sheetNames = grids.flatMap((g) => (g.name === null ? [] : [g.name]));
  const read = (grid: Grid): ParsedFile => ({ ...readSheet(grid, kind), sheetName: grid.name, sheetNames });

  if (sheet !== "best") {
    const grid = sheet.name === null ? grids[0] : grids.find((g) => g.name === sheet.name);
    if (!grid) throw new UserError(`The file has no sheet called "${sheet.name}" with data in it.`);
    return read(grid);
  }
  if (grids.length === 1) return read(grids[0]!);
  // The best-fitting sheet that can be read and has data rows. One that can't
  // (a Tally register missing a column, say) doesn't block the upload: the
  // admin can still choose it and see why.
  const ranked = grids.map((g, i) => ({ g, i, score: fit(kind, g) })).sort((a, b) => b.score - a.score || a.i - b.i);
  let firstProblem: UserError | null = null;
  for (const { g } of ranked) {
    try {
      const parsed = read(g);
      if (parsed.rows.length > 0) return parsed;
      firstProblem ??= new UserError(`Sheet "${g.name}" has a header row but no data.`);
    } catch (err) {
      if (!(err instanceof UserError)) throw err;
      firstProblem ??= err;
    }
  }
  throw firstProblem!;
}
