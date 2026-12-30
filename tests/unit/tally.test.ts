import { describe, expect, it } from "vitest";
import { ledgerKind, type Cell } from "@/lib/import-values";
import { autoMap, mappingProblems } from "@/server/imports/fields";
import { parseImportFile } from "@/server/imports/parse";
import {
  TALLY_COLUMNS,
  flattenTallySalesRegister,
  isTallySalesRegister,
  missingTallyColumns,
  parseVariant,
  readContactDetails,
  shareAmount,
} from "@/server/imports/tally";
import { fakeImei, registerRows, registerWorkbook, type TallyBill } from "../support/tally";

describe("reading a Tally buyer's address", () => {
  it("takes out a labelled mobile number and the payment note at the end", () => {
    expect(readContactDetails("TEST ROAD, ITKHOLA, CACHAR, ASSAM, MOB-9000011111, CASH")).toEqual({
      paymentNote: "CASH",
      name: null,
      mobile: "+919000011111",
      altMobile: null,
      dob: null,
      address: "TEST ROAD, ITKHOLA, CACHAR, ASSAM",
    });
  });

  it("reads a date of birth and the other ways of writing the number", () => {
    const a = readContactDetails("MEHERPUR, 788015, CACHAR, ASSAM, Mobile Number: 9000022222, DOB.12/03/1990, BAJAJ FINANCE");
    expect(a).toMatchObject({ mobile: "+919000022222", dob: "12/03/1990", address: "MEHERPUR, 788015, CACHAR, ASSAM" });
    const b = readContactDetails("Silchar, Cachar, ASSAM - 788005., DOB.03-05-1982, Mobile Number : 9000033333, TVS FINANCE");
    expect(b).toMatchObject({ mobile: "+919000033333", dob: "03-05-1982", address: "Silchar, Cachar, ASSAM - 788005." });
    expect(readContactDetails("SILCHAR, CACHAR, ASSAM, 788001, 9000044444")).toMatchObject({ mobile: "+919000044444", address: "SILCHAR, CACHAR, ASSAM, 788001" });
    expect(readContactDetails("HOSPITAL ROAD, Ph: +91 90000 55555, CHOLA MANDLAM FINANCE")).toMatchObject({ mobile: "+919000055555", address: "HOSPITAL ROAD" });
  });

  it("keeps a second number as the alternate mobile", () => {
    expect(readContactDetails("LINK ROAD, MOB-9000066666/9000077777")).toMatchObject({ mobile: "+919000066666", altMobile: "+919000077777", address: "LINK ROAD" });
  });

  it("passes on a labelled number that isn't a valid mobile, for the report", () => {
    expect(readContactDetails("SILCHAR, MOB-900008888, ONLINE")).toMatchObject({ mobile: "900008888", address: "SILCHAR" });
  });

  it("uses a labelled grouped mobile without picking up an unlabelled reference or partial serial", () => {
    for (const number of ["+91 (900) 008 0007", "900.008.0007", "90000.80007"]) {
      expect(readContactDetails("Station Road, Mobile: " + number)).toMatchObject({ mobile: "+919000080007", address: "Station Road" });
    }
    expect(readContactDetails("Reference 900.008.0007").mobile).toBeNull();
    expect(readContactDetails("Mobile: 900.008.0007.8").mobile).toBeNull();
    expect(readContactDetails("9000080008, Mobile: 900.008.0007").mobile).toBe("+919000080008");
  });

  it("looks in the narration, then the name, when the address has no number", () => {
    expect(readContactDetails("MALUGRAM, SILCHAR", "Mob 9000099999")).toMatchObject({ mobile: "+919000099999", address: "MALUGRAM, SILCHAR" });
    expect(readContactDetails("MALUGRAM", "", "TEST BUYER 9000012345")).toMatchObject({ name: "TEST BUYER", mobile: "+919000012345" });
  });

  it("drops only a whole payment note, and only from the end", () => {
    expect(readContactDetails("BAJAJ NAGAR, SILCHAR, MOB-9000011111")).toMatchObject({ address: "BAJAJ NAGAR, SILCHAR", paymentNote: null });
    expect(readContactDetails("HOUSE 5, CHOLA ROAD, 9000011111")).toMatchObject({ address: "HOUSE 5, CHOLA ROAD", paymentNote: null });
    expect(readContactDetails("SILCHAR, BAJAJ NAGAR, MOB-9000011111")).toMatchObject({ address: "SILCHAR, BAJAJ NAGAR" });
    expect(readContactDetails("NEAR TVS SHOWROOM, MOB-9000011111, CASH")).toMatchObject({ address: "NEAR TVS SHOWROOM", paymentNote: "CASH" });
    expect(readContactDetails("MEHERPUR, CHOLA MANDLAM FINANCE")).toMatchObject({ address: "MEHERPUR", paymentNote: "CHOLA MANDLAM FINANCE" });
  });

  it("keeps the lines of an address written on several lines", () => {
    expect(readContactDetails("HOUSE 5\nCHOLA ROAD\nSILCHAR 9000011111\nBAJAJ FINANCE")).toMatchObject({
      mobile: "+919000011111",
      address: "HOUSE 5, CHOLA ROAD, SILCHAR",
      paymentNote: "BAJAJ FINANCE",
    });
  });
});

describe("reading RAM and storage from an item name", () => {
  it.each([
    ["REDMI A7 SKY BLUE (3GB+64GB)", "3/64"],
    ["SM-A176BXXX(A17 5G (6/128GB)", "6/128"],
    ["RM 16 PRO PLUS 5G MASTER GREY (8+256)", "8/256"],
    ["POCO C85x 5G 4/64 GOLD", "4/64"],
    ["Vivo V80 Sunrise (8+256G)", "8/256"],
    ["OPPO CPH0000 RENO -16C 5G 8GB+256GB VIOLET", "8/256"],
    ["MOTO EDGE 70 PRO 12+256 TEA", "12/256"],
    ["RM 16T 5G STARLIGHT RED (8 + 128GB)", "8/128"],
    ["SM-X236BXXX(TAB A11+5G (6/128GB)", "6/128"],
    ["Lava Smart 4 (3/32GB) GOLD", "3/32"],
    ["XXXX0HN/A IPHONE 16 128GB Ultramarine", "128GB"],
    ["GLSP000000 PIXEL10A LAVENDER 256G", "256GB"],
    ["Galaxy S24+ 256GB", "256GB"],
    ["IPHONE 16/128GB BLACK", "128GB"],
    ["IPHONE 17 PRO MAX 1TB", "1TB"],
    ["TEMPERED GLASS", null],
    ["A11+5G", null],
  ])("%s → %s", (item, expected) => {
    expect(parseVariant(item)).toBe(expected);
  });
});

describe("sharing a bill's total between its items", () => {
  it("splits by value to the paisa, and the parts add up to the total", () => {
    const [phone, glass] = shareAmount(20500, [16949.15, 423.73]);
    expect(phone! + glass!).toBeCloseTo(20500, 2);
    expect(phone).toBeCloseTo(20000, 1);
    expect(glass).toBeCloseTo(500, 1);
    expect(shareAmount(13000, [11016.95])).toEqual([13000]);
    expect(shareAmount(100, [0, 0, 0])).toEqual([33.33, 33.33, 33.34]);
    expect(shareAmount(null, [1])).toEqual([null]);
  });
});

describe("a Tally sales register (SPEC §3.8)", () => {
  const imeis = Array.from({ length: 12 }, () => fakeImei());
  const bills: TallyBill[] = [
    {
      date: "2026-11-06", billNo: "T/SIL/1", ledger: "Cash", buyer: "Test Buyer One",
      address: "TEST ROAD, ITKHOLA, CACHAR, ASSAM, MOB-9000011111, CASH", gross: 13000,
      items: [{ name: "REDMI A7 SKY BLUE (3GB+64GB)", value: 11016.95, imeis: [imeis[0]!] }],
    },
    {
      date: "2026-11-06", billNo: "T/SIL/2", ledger: "BAJAJ FINANCE LIMITED (DEBTOR)", buyer: "Test Buyer Two",
      address: "MEHERPUR, 788015, CACHAR, ASSAM, Mobile Number: 9000022222, DOB.12/03/1990, BAJAJ FINANCE", gross: 27499,
      items: [{ name: "SM-A176BXXX(A17 5G (6/128GB)", value: 23304.24, imeis: [imeis[1]!] }],
    },
    { date: "2026-11-06", billNo: "T/SIL/3", ledger: "(cancelled )" },
    {
      date: "2026-11-06", billNo: "T/SIL/4", ledger: "TEST TRADERS", buyer: "TEST TRADERS", address: "MARKET ROAD, SILCHAR, 788001",
      gstin: "18AAAAA0000A1Z5", gross: 86399, items: [{ name: "Vivo X300 (8+256G)", value: 73219.49, imeis: [imeis[2]!] }],
    },
    {
      date: "2026-11-06", billNo: "T/SIL/5", ledger: "SBI CURRENT A/C", buyer: "Test Buyer Five", address: "SILCHAR, CACHAR, ASSAM, 9000055555",
      gross: 20500, items: [{ name: "POCO C85x 5G 4/64 GOLD", value: 16949.15, imeis: [imeis[3]!] }, { name: "TEMPERED GLASS", value: 423.73 }],
    },
    {
      date: "2026-11-06", billNo: "T/SIL/6", ledger: "Cash", buyer: "Test Buyer Six", address: "ITKHOLA, SILCHAR, MOB-9000066666", gross: 40000,
      items: [{ name: "RM C83 5G BLOOMING PURPLE (4+64)", qty: 2, value: 33898.3, imeis: [imeis[4]!, imeis[5]!] }],
    },
    {
      date: "2026-11-06", billNo: "T/SIL/7", ledger: "TVS FINANCE LTD(DEBTOR)", buyer: "Test Buyer Seven",
      address: "SILCHAR, CACHAR, ASSAM - 788005., DOB.03-05-2024, Mobile Number : 9000077777, TVS FINANCE", gross: 55999,
      items: [{ name: "MOTO G77 POWER 8+128 RED", value: 47456.78, imeis: [imeis[6]!, imeis[7]!] }],
    },
    {
      date: "2026-11-06", billNo: "T/SIL/8", ledger: "Cash", buyer: "Test Buyer Eight", address: "SILCHAR, MOB-9000088888", gross: 30000,
      items: [{ name: "Vivo Y31 (4+128GB)", qty: 2, value: 25423.73, imeis: [imeis[8]!, imeis[9]!, imeis[10]!] }],
    },
  ];
  const grid = registerRows(bills, { dates: "text" }) as Cell[][];
  const register = flattenTallySalesRegister(grid);
  const col = (i: number, key: keyof typeof TALLY_COLUMNS) => register.rows[i]![Object.keys(TALLY_COLUMNS).indexOf(key)];

  it("is recognised by its header row, below the title rows", () => {
    expect(isTallySalesRegister(grid)).toBe(true);
    expect(missingTallyColumns(grid)).toEqual([]);
    expect(isTallySalesRegister([["Name", "Mobile"], ["A", "9000011111"]])).toBe(false);
    // The shop's own sheets, even with Tally-like headers, are plain tables.
    expect(isTallySalesRegister([["Date", "Particulars", "Voucher No.", "Mobile", "IMEI", "Gross Total"]])).toBe(false);
    expect(isTallySalesRegister([["Date", "Particulars", "Voucher No.", "Amount"]])).toBe(false);
  });

  it("makes one row per item, keeping each row's place in the spreadsheet", () => {
    expect(register.headers).toEqual(Object.values(TALLY_COLUMNS));
    expect(register.summary).toEqual({ bills: 8, items: 8, skipped: 2, itemLines: 8 });
    // Title rows 1–7, header row 8, then bill, item and IMEI rows.
    expect(register.meta.map((m) => m.row)).toEqual([10, 13, 15, 16, 20, 22, 25, 26, 28, 32]);
    expect(register.meta.map((m) => m.ref)).toEqual(["T/SIL/1", "T/SIL/2", "T/SIL/3", "T/SIL/4", "T/SIL/5", "T/SIL/5", "T/SIL/6", "T/SIL/6", "T/SIL/7", "T/SIL/8"]);
  });

  it("reads the customer, the phone and the amount", () => {
    expect(register.rows[0]).toEqual([
      "T/SIL/1", "2026-11-06", "Test Buyer One", "+919000011111", null, "TEST ROAD, ITKHOLA, CACHAR, ASSAM", null,
      "REDMI A7 SKY BLUE (3GB+64GB)", "3/64", imeis[0], null, 13000, "Cash",
    ]);
    expect(col(1, "dob")).toBe("1990-03-12");
    expect(col(1, "ledger")).toBe("BAJAJ FINANCE LIMITED (DEBTOR)");
    expect(col(1, "address")).toBe("MEHERPUR, 788015, CACHAR, ASSAM");
  });

  it("skips cancelled bills and trade sales with a GSTIN and no mobile", () => {
    expect(register.meta[2]).toEqual({ row: 15, ref: "T/SIL/3", skip: "Cancelled in Tally." });
    expect(register.meta[3]!.skip).toMatch(/GSTIN/);
  });

  it("shares a bill's total between a phone and an accessory", () => {
    expect(col(4, "imei1")).toBe(imeis[3]);
    expect(col(5, "imei1")).toBeNull();
    expect(col(5, "model")).toBe("TEMPERED GLASS");
    expect((col(4, "amount") as number) + (col(5, "amount") as number)).toBeCloseTo(20500, 2);
  });

  it("splits a line of two phones into two purchases, one per IMEI", () => {
    expect([col(6, "imei1"), col(7, "imei1")]).toEqual([imeis[4], imeis[5]]);
    expect([col(6, "amount"), col(7, "amount")]).toEqual([20000, 20000]);
  });

  it("reads two IMEIs under one phone as IMEI 1 and IMEI 2, and leaves out an impossible date of birth", () => {
    expect([col(8, "imei1"), col(8, "imei2")]).toEqual([imeis[6], imeis[7]]);
    expect(col(8, "dob")).toBeNull();
    expect(register.meta[8]!.notes?.[0]).toMatch(/doesn't look right/);
  });

  it("fails a line whose IMEIs don't match its quantity", () => {
    expect(register.meta[9]!.error).toMatch(/quantity is 2 but 3 IMEIs/);
  });

  it("is mapped to the import's fields without any help", () => {
    expect(autoMap("customers", register.headers, {})).toEqual({
      name: "Customer name",
      mobile: "Mobile",
      altMobile: "Alternate mobile",
      address: "Address",
      dob: "Date of birth",
      billNo: "Bill no",
      purchaseDate: "Date",
      model: "Model",
      variant: "Variant",
      imei1: "IMEI 1",
      imei2: "IMEI 2",
      amount: "Amount",
      ledger: "Paid through (Tally ledger)",
    });
  });
});

describe("reading uploaded files", () => {
  it("reads an exported register workbook, with merged title cells and real dates", async () => {
    const imei = fakeImei();
    const file = await registerWorkbook([
      { date: "2026-11-06", billNo: "T/SIL/9", ledger: "Cash", buyer: "Test Buyer", address: "SILCHAR, MOB-9000011111", gross: 13000, items: [{ name: "REDMI A7 (3GB+64GB)", value: 11016.95, imeis: [imei] }] },
    ]);
    const sheet = await parseImportFile("register.xlsx", file);
    expect(sheet.format).toBe("tally-sales-register");
    expect(sheet.rows).toHaveLength(1);
    expect(sheet.rows[0]!.slice(0, 4)).toEqual(["T/SIL/9", "2026-11-06", "Test Buyer", "+919000011111"]);
    expect(sheet.rows[0]![9]).toBe(imei);
    expect(sheet.meta[0]).toEqual({ row: 10, ref: "T/SIL/9" });
  });

  it("asks for the Gross Total column when a register has none", async () => {
    const rows = registerRows([{ date: "2026-11-06", billNo: "T/1", ledger: "Cash" }], { dates: "text" });
    const csv = rows.map((r) => r.map((c, i) => (rows[7]![i] === "Gross Total" ? "" : String(c ?? ""))).join(",")).join("\n");
    await expect(parseImportFile("register.csv", Buffer.from(csv))).rejects.toThrow(/no Gross Total column/);
  });

  it("skips a title row above a plain table's header and numbers rows as in the sheet", async () => {
    const sheet = await parseImportFile("list.csv", Buffer.from("Customer list 2026\nName,Mobile\nA,9000011111\n\nB,9000022222\n"));
    expect(sheet.format).toBe("table");
    expect(sheet.headers).toEqual(["Name", "Mobile"]);
    expect(sheet.meta.map((m) => m.row)).toEqual([3, 4, 5]);
  });
});

describe("a Tally register's harder cases", () => {
  const read = (bills: TallyBill[]) => flattenTallySalesRegister(registerRows(bills, { dates: "text" }) as Cell[][]);
  const imei = fakeImei();

  it("reads labelled IMEIs, and keeps one the spreadsheet mangled for the report", () => {
    const register = read([
      { date: "2026-11-06", billNo: "H/1", ledger: "Cash", buyer: "A", address: "MOB-9000011111", gross: 100, items: [{ name: "Vivo Y19 (4/64GB)", value: 84.75, imeis: [`IMEI1: ${imei}`] }] },
      { date: "2026-11-06", billNo: "H/2", ledger: "Cash", buyer: "B", address: "MOB-9000022222", gross: 100, items: [{ name: "Vivo Y19 (4/64GB)", value: 84.75, imeis: ["3.52099880000012E+14"] }] },
    ]);
    expect(register.rows[0]![9]).toBe(imei);
    expect(register.rows[1]![9]).toBe("3.52099880000012E+14");
  });

  it("says when a phone-like item has no IMEI, or the address and ledger disagree", () => {
    const register = read([
      { date: "2026-11-06", billNo: "H/3", ledger: "Cash", buyer: "C", address: "SILCHAR, MOB-9000033333, BAJAJ FINANCE", gross: 15000, items: [{ name: "REDMI 13C (4/128GB)", value: 12711.86 }] },
      { date: "2026-11-06", billNo: "H/4", ledger: "Cash", buyer: "D", address: "SILCHAR, MOB-9000044444", gross: 500, items: [{ name: "TEMPERED GLASS", value: 423.73 }] },
    ]);
    expect(register.meta[0]!.notes).toEqual([
      'The address says "BAJAJ FINANCE" but the ledger is "Cash". Check how this bill was paid.',
      'No IMEI is listed under "REDMI 13C (4/128GB)", so it was imported without one. If it\'s a phone, add its IMEI in Tally and import the file again.',
    ]);
    expect(register.meta[1]!.notes).toBeUndefined();
  });

  it("refuses a register without item lines, or without the columns it needs", async () => {
    const noItems = registerRows([{ date: "2026-11-06", billNo: "H/5", ledger: "Cash", buyer: "E", address: "MOB-9000055555", gross: 100 }], { dates: "text" });
    const csv = (rows: unknown[][]) => Buffer.from(rows.map((r) => r.map((c) => String(c ?? "")).join(",")).join("\n"));
    await expect(parseImportFile("r.csv", csv(noItems))).rejects.toThrow(/no item lines/);
    const header = noItems[7]!;
    const noValue = noItems.map((r) => r.filter((_, i) => header[i] !== "Quantity" && header[i] !== "Value"));
    await expect(parseImportFile("r.csv", csv(noValue))).rejects.toThrow(/no Value column/);
  });

  it("is read as a register only for the customers import", async () => {
    const file = await registerWorkbook([{ date: "2026-11-06", billNo: "H/6", ledger: "Cash", buyer: "F", address: "MOB-9000066666", gross: 100, items: [{ name: "Item", value: 84.75 }] }]);
    expect((await parseImportFile("r.xlsx", file, "customers")).format).toBe("tally-sales-register");
    expect((await parseImportFile("r.xlsx", file, "emi_payments")).format).toBe("table");
  });
});

describe("Tally ledgers, before checking the lender list", () => {
  it.each([
    ["Cash", "cash"],
    ["SBI CURRENT A/C", "bank"],
    ["IDFC FIRST BANK LTD", "bank"],
    ["HDFC CREDIT CARD", "bank"],
    ["UPI COLLECTIONS", "bank"],
    ["UPI Debtor", "bank"],
    ["CARD PAYMENT (DEBTOR)", "bank"],
    ["PINLAB PAYMENT DEBTOR", "bank"],
    ["Pine Labs Pvt Ltd (Debtor)", "bank"],
    ["Pine Labs Finance (Debtor)", "finance"],
    ["ABC Capital (Debtor)", "finance"],
    ["BAJAJ FINANCE LIMITED (DEBTOR)", "finance"],
    ["BAJAJ FINANCE 123456 (DEBTOR)", "finance"],
    ["XYZ FINANCE A/C", "finance"],
    ["BAJAJ FINSERV EMI CARD", "finance"],
    ["IDFC FIRST BANK (DEBTOR)", "finance"],
    ["HOME CREDIT INDIA", "finance"],
    ["TEST TRADERS", "other"],
  ] as const)("reads the ledger %s as %s", (ledger, kind) => {
    expect(ledgerKind(ledger)).toBe(kind);
  });
});

describe("the EMI details import's columns", () => {
  const headers = ["IMEI", "Mobile", "EMI", "Tenure", "First EMI date", "Paid"];
  it("needs a way to find the purchase and something to set", () => {
    expect(mappingProblems("emi_payments", { emiAmount: "EMI" }, headers)[0]).toMatch(/at least one of agreement number, IMEI, bill number or mobile/);
    expect(mappingProblems("emi_payments", { imei1: "IMEI" }, headers)[0]).toMatch(/amount paid, or for the EMI details/);
    expect(mappingProblems("emi_payments", { mobile: "Mobile", emiAmount: "EMI", tenureMonths: "Tenure", firstDueDate: "First EMI date" }, headers)).toEqual([]);
  });
});
