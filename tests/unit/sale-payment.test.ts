import { describe, expect, it } from "vitest";
import { lenderLookup, splitJournal, type JournalLine } from "@/lib/payment-split";
import { paymentAmounts, paymentNotes, paymentTypeLabel, salePayment, settlesInFull, type PaidBill } from "@/lib/sale-payment";

const lookup = lenderLookup([{ id: 1, name: "Bajaj Finance", aliases: [] }]);
const ledger = "Test Customer A";
const LENDER = "BAJAJ FINANCE LIMITED (DEBTOR)";
const dr = (name: string, rupees: number): JournalLine => ({ ledger: name, debit: true, amountPaise: rupees * 100 });
const cr = (name: string, rupees: number): JournalLine => ({ ledger: name, debit: false, amountPaise: rupees * 100 });
const journal = (...entries: JournalLine[]) => splitJournal(entries, ledger, lookup)!;
const read = (bill: Partial<PaidBill>) =>
  salePayment({ partyLedger: ledger, totalPaise: 3_100_000, onlyBill: true, shared: false, splits: [], ...bill }, lookup);
const cashSale = { payment: "cash" as const, lender: null };
const financeSale = { payment: "finance" as const, lender: "Bajaj Finance" };

describe("salePayment", () => {
  it("splits a bill settled by a lender and the customer, even when the sale is recorded as cash", () => {
    const payment = read({ splits: [journal(dr("Cash", 5000), dr("UPI Debtor", 1000), dr("Pine Labs", 1000), dr(LENDER, 24000), cr(ledger, 31000))] });
    expect(payment).toEqual({
      status: "split", financePaise: 2_400_000, cashPaise: 500_000, upiPaise: 100_000, pineLabsPaise: 100_000,
      otherPaise: 0, discountPaise: 0, unsettledPaise: 0, extraPaise: 0, lenders: ["Bajaj Finance"],
    });
    expect(paymentTypeLabel(cashSale, payment)).toBe("Finance · Bajaj Finance");
    expect(paymentNotes(payment)).toEqual([]);
  });

  it("keeps card, discount and unsettled parts, so the figures add up to the bill", () => {
    const payment = read({ splits: [journal(dr("Cash", 20000), dr("CARD PAYMENT DEBTOR", 5000), dr("Discount allowed", 500), cr(ledger, 25500))] });
    expect(paymentTypeLabel(cashSale, payment)).toBe("Cash + Other");
    expect(paymentNotes(payment)).toEqual([
      { label: "Card, bank or other", amountPaise: 500_000 },
      { label: "Discount", amountPaise: 50_000 },
      { label: "Not settled yet", amountPaise: 550_000 },
    ]);
    expect(paymentAmounts(payment).reduce((n, row) => n + row.amountPaise, 0)).toBe(3_100_000);
  });

  it.each([
    ["Cash", "cashPaise", "Cash"],
    ["UPI Debtor", "upiPaise", "UPI"],
    ["PINE LABS PVT LTD", "pineLabsPaise", "Pine Labs"],
    ["CARD PAYMENT DEBTOR", "otherPaise", "Other"],
  ])("counts a bill made out to %s in full", (partyLedger, key, label) => {
    const payment = read({ partyLedger });
    expect(payment).toMatchObject({ status: "split", financePaise: 0, [key]: 3_100_000 });
    expect(paymentTypeLabel(cashSale, payment)).toBe(label);
    expect(paymentAmounts(payment)).toHaveLength(1);
  });

  it("gives no amounts for a bill made out to a lender, or without a Tally ledger", () => {
    for (const partyLedger of [LENDER, null, " "]) expect(read({ partyLedger })).toEqual({ status: "recorded" });
    expect(paymentTypeLabel(financeSale, { status: "recorded" })).toBe("Finance · Bajaj Finance");
    expect(paymentTypeLabel(cashSale, { status: "recorded" })).toBe("Cash, UPI or card");
  });

  it("waits for a journal, and treats a reversed one as none", () => {
    const paid = journal(dr("Cash", 31000), cr(ledger, 31000));
    const reversed = journal(dr(ledger, 31000), cr("Cash", 31000));
    expect(read({})).toEqual({ status: "waiting" });
    expect(read({ splits: [paid, reversed] })).toEqual({ status: "waiting" });
    expect(paymentTypeLabel(cashSale, { status: "waiting" })).toBe("No payment journal found");
    expect(paymentTypeLabel(financeSale, { status: "waiting" })).toBe("Finance · Bajaj Finance");
  });

  it("doesn't guess when the journals may be for something else", () => {
    const part = journal(dr("Cash", 10000), cr(ledger, 10000));
    const full = journal(dr("Cash", 31000), cr(ledger, 31000));
    const mixed = journal(dr("Cash", 40000), cr(ledger, 31000), cr("Someone Else", 9000));
    expect(read({ splits: [full], shared: true })).toEqual({ status: "unclear" });
    expect(read({ splits: [mixed] })).toEqual({ status: "unclear" });
    expect(read({ splits: [full, part] })).toEqual({ status: "unclear" });
    expect(read({ splits: [part] })).toMatchObject({ status: "split", unsettledPaise: 2_100_000 });
    expect(read({ splits: [part], onlyBill: false })).toEqual({ status: "unclear" });
    expect(read({ splits: [full], onlyBill: false })).toMatchObject({ status: "split", cashPaise: 3_100_000 });
    expect(paymentTypeLabel(cashSale, { status: "unclear" })).toBe("Unclear in Tally");
  });

  it("shows a sale settled for a little more than its bill, and says by how much", () => {
    const over = journal(dr("Cash", 2000), dr(LENDER, 18297), cr(ledger, 20297));
    for (const onlyBill of [true, false]) {
      const payment = read({ splits: [over], totalPaise: 1_999_900, onlyBill });
      expect(payment).toMatchObject({ status: "split", financePaise: 1_829_700, cashPaise: 200_000, extraPaise: 29_800, unsettledPaise: 0 });
      expect(paymentNotes(payment)).toEqual([{ label: "Over the bill by", amountPaise: 29_800 }]);
    }
    expect(settlesInFull(1_050_000, 1_000_000)).toBe(true);
    expect(settlesInFull(1_050_001, 1_000_000)).toBe(false);
    expect(settlesInFull(999_900, 1_000_000)).toBe(true);
    expect(settlesInFull(999_899, 1_000_000)).toBe(false);
    // Five per cent of a small bill is less than its rounding.
    expect(settlesInFull(1_100, 1_000)).toBe(true);
  });

  it("allows for a bill rounded to the rupee", () => {
    const full = journal(dr("Cash", 31000), cr(ledger, 31000));
    expect(read({ splits: [full], totalPaise: 3_099_950, onlyBill: false })).toMatchObject({ status: "split", unsettledPaise: 0 });
    expect(read({ splits: [full], totalPaise: 3_100_049, onlyBill: false })).toMatchObject({ status: "split", unsettledPaise: 0 });
  });

  it("names a finance company that isn't in the lender list", () => {
    const payment = read({ splits: [journal(dr("NEW EASY FINANCE (DEBTOR)", 31000), cr(ledger, 31000))] });
    expect(payment).toMatchObject({ financePaise: 3_100_000 });
    expect(paymentTypeLabel(cashSale, payment)).toBe("Finance · NEW EASY FINANCE (DEBTOR)");
  });
});
