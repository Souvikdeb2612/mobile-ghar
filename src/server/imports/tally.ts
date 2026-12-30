/**
 * TallyPrime's sales register (the "TAX INVOICE Register", exported with item
 * details and IMEIs), read as it comes (SPEC §3.8; docs/decisions.md,
 * 2026-11-08).
 *
 * The export starts with title rows (company, address, report name, period)
 * and a header row (Date, Particulars, Buyer, Buyer Address, …, Voucher No.,
 * …, Quantity, Rate, Value, Gross Total). Then, for each bill:
 *
 *   bill row   date · ledger (Cash, a bank account or the finance company) ·
 *              buyer · buyer's address · voucher (bill) number · gross total
 *   item rows  item name · quantity · rate · value
 *   IMEI rows  the IMEI, in the Particulars column, under its item
 *
 * and a Grand Total row at the end. The buyer's mobile number, and for finance
 * sales often a date of birth ("DOB.12/03/1990"), are typed into the address,
 * which usually ends with how the bill was paid ("CASH", "BAJAJ FINANCE").
 *
 * The register becomes one row per item (per phone when a line has several)
 * in columns the customers import already understands.
 */
import type { PlainDate } from "@/lib/dates";
import { ledgerKind, normaliseHeader, parseFlexibleDate, type Cell } from "@/lib/import-values";
import { normaliseMobile } from "@/lib/phone";
import type { ParsedSheet, RowMeta } from "./sheet";

/** The columns a register becomes, named so the column mapping finds them by itself. */
export const TALLY_COLUMNS = {
  billNo: "Bill no",
  date: "Date",
  name: "Customer name",
  mobile: "Mobile",
  altMobile: "Alternate mobile",
  address: "Address",
  dob: "Date of birth",
  model: "Model",
  variant: "Variant",
  imei1: "IMEI 1",
  imei2: "IMEI 2",
  amount: "Amount",
  ledger: "Paid through (Tally ledger)",
} as const;
type OutKey = keyof typeof TALLY_COLUMNS;
const OUT_KEYS = Object.keys(TALLY_COLUMNS) as OutKey[];

// ---------------------------------------------------------------------------
// Finding the register's columns
// ---------------------------------------------------------------------------

type Column = "date" | "ledger" | "buyer" | "address" | "consigneeAddress" | "billNo" | "gstin" | "narration" | "quantity" | "value" | "gross";

const COLUMN_NAMES: Record<Column, string[]> = {
  date: ["date"],
  ledger: ["particulars"],
  buyer: ["buyer", "buyer name", "party name"],
  address: ["buyer address", "address"],
  consigneeAddress: ["consignee address"],
  billNo: ["voucher no", "vch no", "voucher number"],
  gstin: ["gstin uin", "gstin", "buyer gstin"],
  narration: ["narration"],
  quantity: ["quantity", "qty"],
  value: ["value"],
  gross: ["gross total"],
};

type Header = { index: number; columns: Partial<Record<Column, number>> };

// Tally puts control characters in some headers ("\u0004 All Items").
const headerName = (c: Cell | undefined) => normaliseHeader(String(c ?? "").replace(/[\u0000-\u001f]/g, ""));

/**
 * The register's header row: Date, Particulars and Voucher No., and also Gross
 * Total, Buyer Address or a "… Register" title above it. A sheet with its own
 * Mobile, IMEI or Model column is the shop's own table, not a register.
 */
function findHeader(grid: Cell[][]): Header | null {
  for (let i = 0; i < Math.min(grid.length, 40); i++) {
    const names = (grid[i] ?? []).map(headerName);
    const columns: Partial<Record<Column, number>> = {};
    for (const [column, aliases] of Object.entries(COLUMN_NAMES) as Array<[Column, string[]]>) {
      const at = names.findIndex((n) => aliases.includes(n));
      if (at !== -1) columns[column] = at;
    }
    if (columns.date === undefined || columns.ledger === undefined || columns.billNo === undefined) continue;
    if (names.some((n) => /\b(?:mobile|imei|model)\b/.test(n))) return null;
    const titled = grid.slice(0, i).some((r) => r.some((c) => /\bregister\b/i.test(String(c ?? ""))));
    if (columns.gross !== undefined || columns.address !== undefined || titled) return { index: i, columns };
  }
  return null;
}

/** A register is recognised by its header row (see findHeader). */
export function isTallySalesRegister(grid: Cell[][]): boolean {
  return findHeader(grid) !== null;
}

// ---------------------------------------------------------------------------
// Reading values
// ---------------------------------------------------------------------------

const text = (c: Cell | undefined) => (c === null || c === undefined ? "" : String(c).replace(/\s+/g, " ").trim());
/** Text with its line breaks, which separate parts of an address like commas. */
const lines = (c: Cell | undefined) => (c === null || c === undefined ? "" : String(c).trim());

/** 13000, "13,000.00 Dr", "1 NOS" → a number. */
function numberIn(c: Cell | undefined): number | null {
  if (c === null || c === undefined || typeof c === "boolean") return null;
  if (typeof c === "number") return Number.isFinite(c) ? c : null;
  const m = /^-?\d+(?:\.\d+)?/.exec(c.replace(/[₹,\s]/g, ""));
  return m ? Number(m[0]) : null;
}

const IMEI_LABEL = /\b(?:imei\s*(?:no\.?|number)?\s*[12]?|sr\.?\s*no\.?|s\/n|serial(?:\s*no\.?)?)\s*[:.#=-]?\s*/gi;

/**
 * The IMEIs on an IMEI row: one or two, as bare digits or labelled
 * ("IMEI1: 3520…"). A number the spreadsheet turned into "3.52E+14", or one
 * with too few digits, is kept as written so the report can say what's wrong.
 */
function imeisIn(c: Cell | undefined): string[] | null {
  if (typeof c === "number") return Number.isSafeInteger(c) && c >= 1e7 ? [String(c)] : null;
  const s = text(c);
  if (!s) return null;
  if (/^\d(?:\.\d+)?e\+\d+$/i.test(s)) return [s];
  const bare = s.replace(IMEI_LABEL, " ").trim();
  if (/^[\d\s,/;|.-]+$/.test(bare)) {
    const tokens = bare.split(/[\s,/;|]+/).map((t) => t.replace(/[.-]/g, "")).filter(Boolean);
    if (tokens.length > 1 && tokens.every((t) => t.length >= 14)) return tokens;
    const digits = bare.replace(/\D/g, "");
    return digits.length >= 8 ? [digits] : null;
  }
  // Text around the numbers, as in "IMEI1: 3520… IMEI2: 3520…".
  const runs = bare.match(/(?<!\d)\d{14,17}(?!\d)/g);
  return bare !== s && runs ? runs : null;
}

const MOBILE_RE = /(?<!\d)(?:\+?91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/g;
const LABEL = String.raw`\b(?:mob(?:ile)?|ph(?:one)?|cell|contact|whats\s?app)\b\.?\s*(?:no\b\.?|number|num\b)?\s*[:.\-]*\s*`;
const LABELLED_NUMBER_RE = new RegExp(`${LABEL}(\\+?\\d[\\d\\s-]{4,16}\\d)`, "gi");
// Accept explicitly labelled, grouped numbers using the same separators as
// normaliseMobile. Never join address lines or read part of a longer serial.
const GROUPED_NUMBER = String.raw`(?:\([6-9]\d{2}\)[ .-]?\d{3}[ .-]\d{4}|[6-9]\d{2}[ .-]\d{3}[ .-]\d{4}|[6-9]\d{4}\.\d{5})`;
const GROUPED_MOBILE_RE = new RegExp(String.raw`${LABEL}((?:\+?91[ .-]?|0)?${GROUPED_NUMBER})(?![ .-]?\d)`, "gi");
const ORPHAN_LABEL_RE = new RegExp(`${LABEL}(?=$|[,;/])`, "gi");
const DOB_RE = /(?:\bd\.?\s?o\.?\s?b\b\.?|\bdate of birth\b)\s*[:.\-]?\s*(\d{1,2}[/.\-]\d{1,2}[/.\-](?:\d{4}|\d{2}))(?!\d)/i;
/**
 * How the bill was paid, written as the last part of the address: "CASH",
 * "ONLINE", "CARD PMT", or a finance company ("BAJAJ FINANCE", "CHOLA MANDLAM
 * FINANCE"). The whole part must be such a note, so "CHOLA ROAD" or "NEAR TVS
 * SHOWROOM" stay in the address.
 */
const PAYMENT_NOTE =
  /^(?:by\s+)?(?:cash|online|card(?:\s*(?:pmt|payment|swipe))?|upi|neft|rtgs|imps|cheque|chq|paytm|phone ?pe|g ?pay|emi|(?:[a-z]+\s+){0,2}(?:finance|financ|finserv|fin|mandalam|mandlam|mandlom)(?:\s+[a-z]+){0,2})$/i;

export type ContactDetails = {
  /** The payment note taken off the end of the address, such as "BAJAJ FINANCE". */
  paymentNote: string | null;
  name: string | null;
  /** The first valid mobile found, or a labelled number that isn't valid, for the report to show. */
  mobile: string | null;
  altMobile: string | null;
  /** As written, e.g. "12/03/1990". */
  dob: string | null;
  /** The address without the numbers, the date of birth and the payment note. */
  address: string | null;
};

// Spaces and separators left at either end once numbers are taken out ("MOB-x/y" leaves "/").
const tidy = (s: string) => s.replace(/\s+/g, " ").replace(/^[\s,.:;/&\-]+|[\s,:;/&\-]+$/g, "").trim();

/**
 * Mobile numbers and a date of birth typed into a Tally address:
 * "TEST ROAD, ITKHOLA, CACHAR, ASSAM, MOB-90000xxxxx, CASH" or
 * "MEHERPUR, 788015, CACHAR, ASSAM, Mobile Number: 90000xxxxx,
 * DOB.12/03/1990, BAJAJ FINANCE". The narration and then the buyer's name are
 * searched when the address has no mobile number.
 */
export function readContactDetails(address: string, narration = "", name = ""): ContactDetails {
  const mobiles: string[] = [];
  const invalid: string[] = [];
  let dob: string | null = null;

  const take = (input: string, withDob: boolean): string => {
    let s = input;
    if (withDob && !dob) {
      const d = DOB_RE.exec(s);
      if (d) {
        dob = d[1]!;
        s = s.replace(d[0], " ");
      }
    }
    s = s.replace(MOBILE_RE, (m) => {
      const e164 = normaliseMobile(m);
      if (!e164) return m;
      if (!mobiles.includes(e164)) mobiles.push(e164);
      return " ";
    });
    s = s.replace(GROUPED_MOBILE_RE, (whole, digits: string) => {
      const e164 = normaliseMobile(digits);
      if (!e164) return whole;
      if (!mobiles.includes(e164)) mobiles.push(e164);
      return " ";
    });
    s = s.replace(LABELLED_NUMBER_RE, (_whole, digits: string) => {
      invalid.push(digits.replace(/\D/g, ""));
      return " ";
    });
    return s.replace(ORPHAN_LABEL_RE, " ");
  };

  const rest = take(address, true);
  if (mobiles.length === 0) take(narration, true);
  const cleanName = tidy(take(name, false));

  const parts = rest.split(/[,;\n]+/).map(tidy).filter(Boolean);
  const paymentNote = parts.length && PAYMENT_NOTE.test(parts.at(-1)!) ? parts.pop()! : null;

  return {
    paymentNote,
    name: cleanName || null,
    mobile: mobiles[0] ?? invalid[0] ?? null,
    altMobile: mobiles[1] ?? null,
    dob,
    address: parts.join(", ") || null,
  };
}

const STORAGE_GB = new Set([8, 16, 32, 64, 128, 256, 512]);

/**
 * RAM and storage from an item name: "REDMI 15A 5G (4GB+64GB)" → 4/64,
 * "SM-A176B (A17 5G (6/128GB)" → 6/128, "IPHONE 16 128GB" → 128GB. Numbers
 * stuck to a model name ("S24+", "A11+5G") are not read as RAM.
 */
export function parseVariant(item: string): string | null {
  const s = item.toUpperCase();
  // Apple doesn't sell by RAM, and "IPHONE 16/128GB" is the iPhone 16.
  const apple = /\bI ?PHONE\b|\bIPAD\b/.test(s);
  const pair = apple ? null : /(?<![A-Z0-9])(\d{1,2})\s*(?:GB?)?\s*[+/]\s*(\d{1,3})\s*(GB?|TB?)?(?![A-Z0-9])/.exec(s);
  if (pair) {
    const ram = Number(pair[1]);
    const size = Number(pair[2]);
    const tb = pair[3]?.startsWith("T");
    if (ram >= 1 && ram <= 32 && (tb ? size >= 1 && size <= 2 : STORAGE_GB.has(size))) return `${ram}/${tb ? `${size}TB` : size}`;
  }
  const single = /(?<![A-Z0-9])(\d{1,3})\s*(GB?|TB)(?![A-Z0-9])/.exec(s);
  if (single) {
    const size = Number(single[1]);
    if (single[2] === "TB" && size >= 1 && size <= 2) return `${size}TB`;
    if (single[2] !== "TB" && STORAGE_GB.has(size) && size >= 16) return `${size}GB`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Bills, items and IMEIs
// ---------------------------------------------------------------------------

type Item = { row: number; name: string; quantity: number | null; value: number | null; imeis: Array<{ value: string; row: number }> };
type Bill = {
  row: number;
  date: Cell;
  billNo: string;
  ledger: string;
  buyer: string;
  address: string;
  narration: string;
  gstin: string;
  gross: number | null;
  items: Item[];
};

function readBills(grid: Cell[][], header: Header): Bill[] {
  const { columns } = header;
  const bills: Bill[] = [];
  for (let i = header.index + 1; i < grid.length; i++) {
    const r = grid[i] ?? [];
    const at = (c: Column): Cell => (columns[c] === undefined ? null : (r[columns[c]!] ?? null));
    const particulars = at("ledger");
    if (/^grand total$/i.test(text(particulars)) || /^grand total$/i.test(text(at("date")))) break;
    const billNo = text(at("billNo"));
    if (billNo || text(at("date"))) {
      bills.push({
        row: i + 1,
        date: at("date"),
        billNo,
        ledger: text(particulars),
        buyer: text(at("buyer")),
        address: lines(at("address")) || lines(at("consigneeAddress")),
        narration: lines(at("narration")),
        gstin: text(at("gstin")),
        gross: numberIn(at("gross")),
        items: [],
      });
      continue;
    }
    const bill = bills.at(-1);
    if (!bill || !text(particulars)) continue;
    const imeis = imeisIn(particulars);
    if (imeis) {
      bill.items.at(-1)?.imeis.push(...imeis.map((value) => ({ value, row: i + 1 })));
      continue;
    }
    const quantity = numberIn(at("quantity"));
    const value = numberIn(at("value"));
    // Lines without a quantity or value aren't items (a ledger line, say).
    if (quantity === null && value === null) continue;
    bill.items.push({ row: i + 1, name: text(particulars), quantity, value, imeis: [] });
  }
  return bills;
}

type Unit = { row: number; model: string | null; imeis: string[]; weight: number; error?: string };

/** One unit per phone: a line of two phones with two IMEIs becomes two purchases. */
function unitsOf(item: Item): Unit[] {
  const qty = item.quantity !== null && Number.isInteger(item.quantity) && item.quantity > 0 ? item.quantity : 1;
  const weight = Math.max(0, item.value ?? 0);
  const { imeis } = item;
  const one = (extra: Partial<Unit> = {}): Unit[] => [{ row: item.row, model: item.name, imeis: [], weight, ...extra }];
  if (imeis.length === 0) return one();
  if (qty === 1) {
    if (imeis.length <= 2) return one({ imeis: imeis.map((x) => x.value) });
    return one({ error: `${imeis.length} IMEIs are listed for one ${item.name}. A phone has one or two; check the bill in Tally.` });
  }
  if (imeis.length === qty) return imeis.map((x) => ({ row: x.row, model: item.name, imeis: [x.value], weight: weight / qty }));
  if (imeis.length === qty * 2) {
    return Array.from({ length: qty }, (_, k) => ({
      row: imeis[2 * k]!.row,
      model: item.name,
      imeis: [imeis[2 * k]!.value, imeis[2 * k + 1]!.value],
      weight: weight / qty,
    }));
  }
  return one({ error: `The quantity is ${qty} but ${imeis.length} IMEIs are listed. Check the bill in Tally.` });
}

/**
 * The bill's gross total (with GST, after discount) shared between its items
 * by their value, to the paisa; the last item takes any rounding difference.
 */
export function shareAmount(total: number | null, weights: number[]): Array<number | null> {
  if (total === null || weights.length === 0) return weights.map(() => null);
  const totalPaise = Math.round(total * 100);
  const sum = weights.reduce((a, b) => a + b, 0);
  const shares = weights.map((w) => (sum > 0 ? Math.floor((totalPaise * w) / sum) : Math.floor(totalPaise / weights.length)));
  shares[shares.length - 1]! += totalPaise - shares.reduce((a, b) => a + b, 0);
  return shares.map((p) => p / 100);
}

const tenYearsBefore = (d: PlainDate) => `${Number(d.slice(0, 4)) - 10}${d.slice(4)}`;

export type TallyRegister = Omit<ParsedSheet, "format"> & { format: "tally-sales-register" };

/** Turns the register into rows for the customers import. Call only when isTallySalesRegister(grid). */
export function flattenTallySalesRegister(grid: Cell[][]): TallyRegister {
  const header = findHeader(grid);
  if (!header) throw new Error("Not a Tally sales register");
  return flattenTallyBills(readBills(grid, header));
}

/** Shared by spreadsheet uploads and the read-only XML connector. */
export function flattenTallyBills(bills: Bill[]): TallyRegister {
  const rows: Cell[][] = [];
  const meta: RowMeta[] = [];
  let items = 0;
  let skipped = 0;
  const itemLines = bills.reduce((n, b) => n + b.items.length, 0);
  const push = (values: Partial<Record<OutKey, Cell>>, m: RowMeta) => {
    rows.push(OUT_KEYS.map((k) => values[k] ?? null));
    meta.push(m);
  };

  for (const bill of bills) {
    const ref = bill.billNo || undefined;
    const base = { billNo: bill.billNo || null, date: bill.date, ledger: bill.ledger || null };
    if (/\bcancel+ed\b/i.test(bill.ledger)) {
      skipped++;
      push(base, { row: bill.row, ref, skip: "Cancelled in Tally." });
      continue;
    }
    const contact = readContactDetails(bill.address, bill.narration, bill.buyer);
    if (!contact.mobile && bill.gstin) {
      skipped++;
      push(base, { row: bill.row, ref, skip: "Sale to a business (it has a GSTIN) with no mobile number." });
      continue;
    }

    const notes: string[] = [];
    let dob: PlainDate | null = null;
    if (contact.dob) {
      const parsed = parseFlexibleDate(contact.dob);
      const billDate = parseFlexibleDate(bill.date);
      if (!parsed) notes.push(`"${contact.dob}" in the address isn't a date, so no date of birth was imported.`);
      else if (parsed < "1920-01-01" || (billDate && parsed > tenYearsBefore(billDate))) {
        notes.push(`The date of birth ${contact.dob} in the address doesn't look right, so it wasn't imported.`);
      } else dob = parsed;
    }
    // Credit sales are made to the customer's own ledger; Cash, banks and lenders aren't names.
    const ledgerSays = ledgerKind(bill.ledger);
    const name = contact.name ?? (ledgerSays === "other" ? bill.ledger : null);
    // The note at the end of the address should agree with the ledger.
    if (contact.paymentNote) {
      const noteSaysFinance = /financ|finserv|fin\b|mandalam|mandlam|mandlom|emi/i.test(contact.paymentNote);
      const ledgerSaysFinance = ledgerSays === "finance";
      if (noteSaysFinance !== ledgerSaysFinance && ledgerSays !== "other") {
        notes.push(`The address says "${contact.paymentNote}" but the ledger is "${bill.ledger}". Check how this bill was paid.`);
      }
    }

    const units: Unit[] = bill.items.length ? bill.items.flatMap(unitsOf) : [{ row: bill.row, model: null, imeis: [], weight: 1 }];
    const amounts = shareAmount(bill.gross, units.map((u) => u.weight));
    units.forEach((u, k) => {
      items++;
      const unitNotes = [...notes];
      if (u.model && u.imeis.length === 0 && !u.error && parseVariant(u.model)) {
        unitNotes.push(`No IMEI is listed under "${u.model}", so it was imported without one. If it's a phone, add its IMEI in Tally and import the file again.`);
      }
      push(
        {
          ...base,
          name,
          mobile: contact.mobile,
          altMobile: contact.altMobile,
          address: contact.address,
          dob,
          model: u.model,
          variant: u.model ? parseVariant(u.model) : null,
          imei1: u.imeis[0] ?? null,
          imei2: u.imeis[1] ?? null,
          amount: amounts[k] ?? null,
        },
        { row: u.row, ref, ...(u.error ? { error: u.error } : {}), ...(unitNotes.length ? { notes: unitNotes } : {}) },
      );
    });
  }

  return {
    headers: OUT_KEYS.map((k) => TALLY_COLUMNS[k]),
    rows,
    meta,
    format: "tally-sales-register",
    summary: { bills: bills.length, items, skipped, itemLines },
  };
}

/** Columns the register must have for its bills and items to be read. */
export function missingTallyColumns(grid: Cell[][]): string[] {
  const header = findHeader(grid);
  if (!header) return [];
  const missing: string[] = [];
  if (header.columns.gross === undefined) missing.push("Gross Total");
  if (header.columns.quantity === undefined && header.columns.value === undefined) missing.push("Value");
  return missing;
}
