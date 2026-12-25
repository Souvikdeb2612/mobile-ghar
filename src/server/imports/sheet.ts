/** An uploaded file as the import sees it (SPEC §3.8). */
import type { Cell } from "@/lib/import-values";

export type SheetFormat = "table" | "tally-sales-register";

/** About one data row: where it is in the file, and anything already decided about it. */
export type RowMeta = {
  /** Row number in the spreadsheet, for the report. */
  row: number;
  /** The bill number, shown in the report next to the row number. */
  ref?: string;
  /** Not imported, with the reason (a cancelled bill, say). */
  skip?: string;
  /** Can't be imported as it stands, with the reason. */
  error?: string;
  /** Shown with the row's outcome. */
  notes?: string[];
};

export type ParsedSheet = {
  headers: string[];
  rows: Cell[][];
  meta: RowMeta[];
  format: SheetFormat;
  /** For VIP cards: rows left out because the card hasn't been given out. */
  unusedCards?: number;
  /** For a Tally register: bills read, rows made from their items, bills skipped, and item lines found. */
  summary?: { bills: number; items: number; skipped: number; itemLines: number };
};
