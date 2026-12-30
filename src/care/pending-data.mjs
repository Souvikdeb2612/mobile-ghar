import { lenders, branches } from "./loan-options.mjs";
export const columns = [
  "name",
  "phone",
  "model",
  "bank",
  "amount",
  "bill_no",
  "bill_date",
  "branch",
];
export const clean = (v) => (typeof v === "string" ? v.trim() : "");
const normal = (v) => clean(v).toLowerCase().replace(/\s+/g, "");
const canonical = (value, options) =>
  options.find((s) => normal(s) === normal(value)) || value;
export function keys(x) {
  const phone = clean(x.phone),
    model = normal(x.model);
  return [
    normal(x.bill_no) || null,
    phone && model ? phone + "|" + model : null,
  ];
}
const money = (v, zero = false) =>
  /^\d+(\.\d{1,2})?$/.test(v) &&
  Number.isSafeInteger(Math.round(+v * 100)) &&
  (zero || +v > 0);
const label = (v) => !!clean(v) && v.length <= 149 && !/[\x00-\x1f]/.test(v);
export function issues(x) {
  /** @type {Record<string,string>} */
  const problems = {};
  if (!label(x.name)) problems.name = "Customer name required";
  if (!/^[6-9]\d{9}$/.test(x.phone))
    problems.phone = "Enter a 10-digit mobile number (6–9 first)";
  if (
    !label(x.model) ||
    /^(n\/?a|unknown|null|none|nil|0+)$/i.test(x.model) ||
    !/[\p{L}\p{N}]/u.test(x.model) ||
    /^(91)?[6-9]\d{9}$/.test(x.model.replace(/[\s()+.-]/g, ""))
  )
    problems.model = "Enter the phone model, not a mobile number";
  if (!lenders.includes(x.bank))
    problems.bank = "Choose a listed finance company";
  if (!money(x.amount)) problems.amount = "Disbursement must be above ₹0";
  return problems;
}

// Quoted commas, escaped quotes, UTF-8 BOM and Windows line endings.
export function parseCSV(raw) {
  if (
    typeof raw !== "string" ||
    !raw.trim() ||
    raw.includes("\u0000") ||
    raw.includes("\uFFFD")
  )
    throw Error("Choose a UTF-8 CSV file.");
  const input = raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n") + "\n";
  let cell = "",
    quoted = false,
    ended = false,
    line = [],
    rows = [];
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (input[i + 1] === '"') {
        cell += '"';
        i++;
      } else {
        quoted = false;
        ended = true;
      }
    } else if (c === "," || c === "\n") {
      line.push(cell.trim());
      cell = "";
      ended = false;
      if (c === "\n") {
        if (line.some(Boolean)) rows.push(line);
        line = [];
      }
    } else if (c === '"' && !cell.trim() && !ended) {
      cell = "";
      quoted = true;
    } else if (ended && /\s/.test(c)) continue;
    else if (ended || c === '"')
      throw Error("Invalid CSV quotation near row " + (rows.length + 1));
    else cell += c;
  }
  if (quoted) throw Error("Unclosed CSV quote");
  const header = (rows.shift() || []).map((k) => k.toLowerCase());
  if (
    header.length !== columns.length ||
    !columns.every((k) => header.includes(k))
  )
    throw Error("Expected columns: " + columns.join(", "));
  if (!rows.length) throw Error("CSV has no customer rows.");
  return rows.map((r, i) => {
    const x = Object.fromEntries(
      columns.map((k) => [k, r[header.indexOf(k)] || ""]),
    );
    x.branch = canonical(x.branch, branches);
    x.bank = canonical(x.bank, lenders);
    if (
      /^\d{1,3}(,\d{2})*,\d{3}(\.\d{1,2})?$/.test(x.amount) ||
      /^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(x.amount)
    )
      x.amount = x.amount.replaceAll(",", "");
    const error =
      r.length !== header.length
        ? "Wrong column count"
        : !branches.includes(x.branch)
          ? "Missing or unknown branch"
          : r.some((s) => s.length > 300 || /[\x00-\x1f]/.test(s))
            ? "Remove line breaks or very long fields"
            : "";
    return { row: i + 2, x, error };
  });
}
export function preview(raw, existing) {
  const bills = new Set(),
    pairs = new Set();
  function remember(x) {
    const [b, p] = keys(x);
    if (b) bills.add(b);
    if (p) pairs.add(p);
  }
  existing.forEach(remember);
  return parseCSV(raw).map(({ row, x, error }) => {
    const [b, p] = keys(x);
    const duplicate =
      b && bills.has(b)
        ? "Bill number already exists"
        : p && pairs.has(p)
          ? "Phone and model already exist"
          : "";
    const errors = Object.values(issues(x));
    const status = error
      ? "invalid"
      : duplicate
        ? "duplicate"
        : errors.length
          ? "review"
          : "new";
    if (!error && !duplicate) remember(x);
    return { row, x, status, reason: error || duplicate || errors.join(" · ") };
  });
}

export function completeRecord(source, fields, owner) {
  const x = { ...source };
  delete x.csvImport;
  if (typeof fields.address === "string" && (owner || !source.address))
    x.address = clean(fields.address)
      .replace(/[\r\n]/g, " ")
      .slice(0, 300);
  const editable = issues(source);
  for (const k of ["name", "phone", "model", "bank", "amount"]) {
    if (owner || Object.hasOwn(editable, k)) x[k] = clean(fields[k]);
  }
  const errors = Object.values(issues(x));
  if (errors.length) throw Error(errors.join(" · "));
  for (const k of ["down", "emi", "term", "first", "day", "lang"])
    x[k] = clean(fields[k]);
  if (!money(x.down, true) || !money(x.emi))
    throw Error("Enter down payment (0 allowed) and a positive monthly EMI.");
  if (
    !/^\d+$/.test(x.term) ||
    +x.term < 1 ||
    +x.term > 120 ||
    !/^\d+$/.test(x.day) ||
    +x.day < 1 ||
    +x.day > 31
  )
    throw Error("Term must be 1–120 months and due day 1–31.");
  if (
    !/^20\d\d-(0[1-9]|1[0-2])$/.test(x.first) ||
    !["English", "বাংলা"].includes(x.lang)
  )
    throw Error("Select first EMI month and language.");
  if (fields.consent !== undefined && typeof fields.consent !== "boolean")
    throw Error("Invalid consent");
  return {
    ...x,
    consent: fields.consent === true,
    closed: false,
    received: false,
    log: {},
    source: "tally",
  };
}
