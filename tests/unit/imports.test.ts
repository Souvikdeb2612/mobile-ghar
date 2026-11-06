import { describe, expect, it } from "vitest";
import { excelSerialToDate, normaliseHeader, parseFlexibleDate, parseLanguage, parsePaymentType } from "@/lib/import-values";
import { autoMap, mappingProblems } from "@/server/imports/fields";

describe("reading spreadsheet values", () => {
  it.each([
    ["2026-11-06", "2026-11-06"],
    ["06/11/2026", "2026-11-06"],
    ["6-11-26", "2026-11-06"],
    ["06.11.2026", "2026-11-06"],
    ["1-Apr-25", "2025-04-01"],
    ["6 Nov 2026", "2026-11-06"],
    ["6-Sept-2026", "2026-09-06"],
    ["31/02/2026", null],
    ["13/13/2026", null],
    ["yesterday", null],
  ])("reads the date %j day-first", (input, expected) => {
    expect(parseFlexibleDate(input)).toBe(expected);
  });

  it("reads Excel date serials", () => {
    expect(excelSerialToDate(45658)).toBe("2025-01-01");
    expect(parseFlexibleDate(45658)).toBe("2025-01-01");
  });

  it("reads payment types and languages", () => {
    expect(parsePaymentType("Bajaj Finance")).toBe("finance");
    expect(parsePaymentType("EMI")).toBe("finance");
    expect(parsePaymentType("Cash")).toBe("cash");
    expect(parsePaymentType("UPI")).toBe("cash");
    expect(parsePaymentType("barter")).toBeNull();
    expect(parseLanguage("Bangla")).toBe("bn");
    expect(parseLanguage("Assamese")).toBe("as");
    expect(parseLanguage("French")).toBeNull();
  });
});

describe("column mapping", () => {
  const headers = ["Party Name", "Mobile No.", "Vch No.", "Date", "IMEI", "Amount", "Financer"];

  it("recognises common Tally and sheet headers", () => {
    expect(normaliseHeader("Mobile No.")).toBe("mobile no");
    expect(autoMap("customers", headers, {})).toMatchObject({
      name: "Party Name",
      mobile: "Mobile No.",
      billNo: "Vch No.",
      purchaseDate: "Date",
      imei1: "IMEI",
      amount: "Amount",
      lender: "Financer",
    });
  });

  it("prefers the saved mapping", () => {
    expect(autoMap("customers", headers, { name: "Mobile No." }).name).toBe("Mobile No.");
  });

  it("requires the key columns", () => {
    expect(mappingProblems("customers", { name: "Party Name" }, headers)).toContain('Choose the column for "Mobile".');
    expect(mappingProblems("emi_payments", { paidAmount: "Amount" }, headers)[0]).toMatch(/at least one of/);
    expect(mappingProblems("customers", { name: "Party Name", mobile: "Party Name" }, headers)).toContain("Each column can only be used for one field.");
  });
});
