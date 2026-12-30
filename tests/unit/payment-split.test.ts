import { describe, expect, it } from "vitest";
import {
  isCustomerLedger,
  journalIssue,
  journalProviders,
  heldBillForJournal,
  lenderLookup,
  paymentKind,
  splitJournal,
  sumSplits,
  type JournalLine,
} from "@/lib/payment-split";

const lookup = lenderLookup([
  { id: 1, name: "Bajaj Finance", aliases: [] },
  { id: 2, name: "TVS Credit", aliases: ["TVS FINANCE LTD(DEBTOR)"] },
  { id: 3, name: "IDFC FIRST Bank", aliases: [] },
]);
const dr = (ledger: string, rupees: number): JournalLine => ({ ledger, debit: true, amountPaise: rupees * 100 });
const cr = (ledger: string, rupees: number): JournalLine => ({ ledger, debit: false, amountPaise: rupees * 100 });

describe("paymentKind", () => {
  it.each([
    ["BAJAJ FINANCE LIMITED (DEBTOR)", "finance", 1],
    ["TVS FINANCE LTD(DEBTOR)", "finance", 2],
    ["IDFC FIRST BANK (DEBTOR)", "finance", 3],
    ["IDFC FIRST BANK A/C", "bank", null],
    ["Cash", "cash", null],
    ["UPI Debtor", "upi", null],
    ["CARD PAYMENT DEBTOR", "bank", null],
    ["SBI CURRENT A/C 30012345678", "bank", null],
    ["DISCOUNT ALLOWED", "discount", null],
    ["Round Off", "discount", null],
    ["NEW EASY FINANCE (DEBTOR)", "unknown_finance", null],
    ["PINE LABS PVT LTD", "pine_labs", null],
    ["PINLAB PAYMENT DEBTOR", "pine_labs", null],
    ["Pine Labs UPI", "pine_labs", null],
    ["Test Customer A", "other", null],
  ])("reads %s as %s", (ledger, kind, lenderId) => {
    expect(paymentKind(ledger, lookup)).toEqual({ kind, lenderId });
  });

  it("treats only a ledger that isn't a payment or lender ledger as a customer's own", () => {
    expect(isCustomerLedger("Test Customer B", lookup)).toBe(true);
    for (const ledger of ["Cash", "BAJAJ FINANCE LIMITED (DEBTOR)", "UPI Debtor", "NEW EASY FINANCE (DEBTOR)", ""]) {
      expect(isCustomerLedger(ledger, lookup)).toBe(false);
    }
  });
});

describe("splitJournal", () => {
  it("splits a finance sale into the lender's amount and what the customer paid", () => {
    const entries = [dr("Cash", 5000), dr("UPI Debtor", 2000), dr("BAJAJ FINANCE LIMITED (DEBTOR)", 24000), cr("Test Customer B", 31000)];
    expect(splitJournal(entries, "test customer  b", lookup)).toEqual({
      settledPaise: 3100000,
      split: true,
      lines: [
        { ledger: "Cash", kind: "cash", lenderId: null, amountPaise: 500000 },
        { ledger: "UPI Debtor", kind: "upi", lenderId: null, amountPaise: 200000 },
        { ledger: "BAJAJ FINANCE LIMITED (DEBTOR)", kind: "finance", lenderId: 1, amountPaise: 2400000 },
      ],
    });
  });

  it("ignores journals that don't touch the ledger, and counts a reversal against it", () => {
    expect(splitJournal([dr("Cash", 100), cr("Someone Else", 100)], "Test Customer A", lookup)).toBeNull();
    const refund = splitJournal([dr("Test Customer A", 1500), cr("Cash", 1500)], "Test Customer A", lookup);
    expect(refund).toMatchObject({ settledPaise: -150000, split: true, lines: [{ kind: "cash", amountPaise: -150000 }] });
  });

  it("doesn't split a journal that settles several ledgers at once", () => {
    const entries = [dr("BAJAJ FINANCE LIMITED (DEBTOR)", 50000), cr("Customer A", 30000), cr("Customer B", 20000)];
    expect(splitJournal(entries, "Customer A", lookup)).toEqual({ settledPaise: 3000000, split: false, lines: [] });
  });
});

describe("journalIssue", () => {
  it("accepts a balanced journal and flags missing or unbalanced lines", () => {
    expect(journalIssue([dr("Cash", 10), cr("A", 10)])).toBeNull();
    expect(journalIssue([dr("Cash", 10)])).toMatch(/ledgers and amounts/);
    expect(journalIssue([dr("", 10), cr("A", 10)])).toMatch(/ledgers and amounts/);
    expect(journalIssue([{ ledger: "Cash", debit: true, amountPaise: Number.NaN }, cr("A", 10)])).toMatch(/ledgers and amounts/);
    expect(journalIssue([dr("Cash", 10), cr("A", 9)])).toMatch(/don't match/);
  });
});

describe("sumSplits", () => {
  it("totals finance by lender and payments by ledger, keeping unknown and unsplit amounts apart", () => {
    const splits = [
      splitJournal([dr("Cash", 5000), dr("BAJAJ FINANCE LIMITED (DEBTOR)", 20000), cr("Test Customer C", 25000)], "Test Customer C", lookup)!,
      splitJournal([dr("CASH", 1000), dr("PINE LABS PVT LTD", 3500), dr("DISCOUNT ALLOWED", 500), cr("Test Customer C", 5000)], "Test Customer C", lookup)!,
      splitJournal([dr("NEW EASY FINANCE (DEBTOR)", 900), cr("Test Customer C", 900)], "Test Customer C", lookup)!,
      splitJournal([dr("Cash", 200), cr("Test Customer C", 100), cr("Other", 100)], "Test Customer C", lookup)!,
    ];
    expect(sumSplits(splits)).toEqual({
      financePaise: 2000000,
      paidPaise: 950000,
      discountPaise: 50000,
      unknownFinancePaise: 90000,
      unsplitPaise: 10000,
      byLender: [{ lenderId: 1, amountPaise: 2000000 }],
      paidBy: [
        { ledger: "Cash", kind: "cash", amountPaise: 600000 },
        { ledger: "PINE LABS PVT LTD", kind: "pine_labs", amountPaise: 350000 },
      ],
      unknownLedgers: ["NEW EASY FINANCE (DEBTOR)"],
    });
  });
});

it("counts a lender once per journal and ignores cash and zero amounts", () => {
  const lenders = lenderLookup([{id: 41, name: "Bajaj Finance", aliases: ["BFL"]}]);
  const line = {ledger: "BFL", debit: true, amountPaise: 500};
  expect([...journalProviders([line, {...line, ledger:"Bajaj Finance"}, {...line, ledger:"Cash"}], lenders)]).toEqual(["Bajaj Finance"]);
  expect(journalProviders([{...line, amountPaise:0}], lenders).size).toBe(0);
});

it("only suggests an unambiguous held bill on the same date in the same company", () => {
  const bill = {sourceId: 1, date:"2026-12-01", party:"Test Buyer", bill:"TEST",issue:null};
  const entry = {ledger:"TEST  BUYER", debit:false, amountPaise:500};
  const journal = {sourceId:1,date:bill.date,entries:[entry]};
  expect(heldBillForJournal(journal,[bill],lookup)).toBe(bill);
  expect(heldBillForJournal(journal,[bill,bill],lookup)).toBeUndefined();
  expect(heldBillForJournal(journal,[{...bill,sourceId:2},{...bill,date:"2026-12-02"}],lookup)).toBeUndefined();
  expect(heldBillForJournal({...journal,entries:[entry,entry]},[bill],lookup)).toBeUndefined();
});
