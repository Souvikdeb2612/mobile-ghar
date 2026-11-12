import { describe, expect, it } from "vitest";
import { excelSerialToDate, isCatchAllName, normaliseHeader, parseFlexibleDate, parseLanguage, parsePaymentType, parseYesNo } from "@/lib/import-values";
import { autoMap, mappingProblems } from "@/server/imports/fields";
import { SALES_HEADER } from "../support/shop-sheet";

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

  it("knows a sheet's catch-all choices, which name no brand or company", () => {
    for (const v of ["OTHERS", "Other", "Other Finance", "other  brand", "Others Finance Company"]) expect(isCatchAllName(v)).toBe(true);
    for (const v of ["Bajaj Finance", "Otherworld Mobiles", "Other Finance Ltd", ""]) expect(isCatchAllName(v)).toBe(false);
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

  it("recognises the shop's sales sheet, apart from its VIP customer ID", () => {
    const headers = [...SALES_HEADER];
    expect(normaliseHeader("Selling Price (₹)")).toBe("selling price");
    const customers = autoMap("customers", headers, {});
    expect(customers).toEqual({
      name: "Customer Name",
      mobile: "Mobile Number",
      billNo: "Bill Number",
      purchaseDate: "Purchase Date",
      brand: "Brand",
      model: "Phone Model",
      variant: "Storage / Variant",
      colour: "Colour",
      imei1: "IMEI / Serial",
      amount: "Selling Price (₹)",
      paymentType: "Sale Type",
      lender: "Finance Company",
      downPayment: "Down Payment (₹)",
      emiAmount: "Monthly EMI (₹)",
      tenureMonths: "EMI Tenure (Months)",
      advanceEmis: "Advance EMI Count (Manual)",
      firstDueDate: "First EMI Due Date",
      remindersOptIn: "EMI Reminder Consent",
      offersOptIn: "Offers Consent",
    });
    expect(autoMap("emi_payments", headers, {})).toEqual({
      imei1: "IMEI / Serial",
      billNo: "Bill Number",
      mobile: "Mobile Number",
      emiAmount: "Monthly EMI (₹)",
      tenureMonths: "EMI Tenure (Months)",
      advanceEmis: "Advance EMI Count (Manual)",
      firstDueDate: "First EMI Due Date",
      downPayment: "Down Payment (₹)",
      paymentType: "Sale Type",
      remindersOptIn: "EMI Reminder Consent",
      offersOptIn: "Offers Consent",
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

describe("VIP cards (SPEC §9 Q5)", () => {
  it("leaves a VIP card column out of the customer, even from an old saved mapping", () => {
    expect(autoMap("customers", ["Name", "Mobile", "VIP Card No"], {})).toEqual({ name: "Name", mobile: "Mobile" });
    expect(autoMap("customers", ["Name", "Mobile", "VIP"], { vipCardNo: "VIP" })).toEqual({ name: "Name", mobile: "Mobile" });
  });
});

describe("consent columns (SPEC §3.8)", () => {
  it("reads Yes and No the ways sheets write them", () => {
    for (const v of ["Yes", " yes ", "Y", "TRUE", true, 1, "Agreed", "✓", "Yes - signed form"]) expect(parseYesNo(v)).toBe(true);
    for (const v of ["No", "n", "FALSE", false, 0, "Not agreed", "Declined", "N/A"]) expect(parseYesNo(v)).toBe(false);
    for (const v of ["", null, "Maybe", "Yesterday", "Nope"]) expect(parseYesNo(v)).toBeNull();
  });
});
