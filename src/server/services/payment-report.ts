/**
 * The Cash, UPI and Pine Labs reports: every bill in the selected dates with
 * money paid that way, and how much. Dates are the sale's. The amounts are the
 * ones Sales data shows for the same bill (docs/decisions.md, 2026-12-25).
 */
import { paymentTypeLabel } from "@/lib/sale-payment";
import type { Db } from "../db";
import { salesFrom, salesOrder, salesWhere, windowFor, type ReportFilter } from "./reports";
import { salePayments, type SaleRowPayment } from "./sale-payments";

export type PaymentMethod = "cash" | "upi" | "pine-labs";

const AMOUNT = { cash: "cashPaise", upi: "upiPaise", "pine-labs": "pineLabsPaise" } as const;

export type MethodBill = {
  /** One of the bill's items, for its link. */
  purchaseId: number;
  date: string;
  billNo: string;
  customerId: number;
  customer: string | null;
  mobile: string;
  /** The bill's items that match the filters. */
  items: string[];
  billPaise: number;
  amountPaise: number;
  paymentType: string;
};

export async function paymentReport(db: Db, f: ReportFilter, method: PaymentMethod) {
  const sales = await salesFrom(db).where(salesWhere(f)).orderBy(...salesOrder);
  const payments = await salePayments(db, sales.map((s) => s.id));

  const bills = new Map<string, { sale: (typeof sales)[number]; payment: SaleRowPayment | undefined; items: string[] }>();
  for (const sale of sales) {
    const payment = payments.get(sale.id);
    // A bill number can repeat across companies. Typed and imported sales have no Tally bill to go by.
    const key = payment ? "tally " + payment.receiptId : [sale.customerId, sale.date, sale.billNo].join(" ");
    const bill = bills.get(key) ?? { sale, payment, items: [] };
    const item = [sale.brand, sale.model, sale.variant].filter(Boolean).join(" · ");
    if (item) bill.items.push(item);
    bills.set(key, bill);
  }

  const rows: MethodBill[] = [];
  let unknownBills = 0;
  for (const { sale, payment, items } of bills.values()) {
    if (payment?.status !== "split") {
      unknownBills++;
      continue;
    }
    const amountPaise = payment[AMOUNT[method]];
    if (amountPaise === 0) continue;
    rows.push({
      purchaseId: sale.id, date: sale.date, billNo: sale.billNo, customerId: sale.customerId, customer: sale.customer, mobile: sale.mobile,
      items, billPaise: payment.billPaise, amountPaise, paymentType: paymentTypeLabel(sale, payment),
    });
  }
  const window = windowFor(rows.length, f.paymentPage);
  return {
    totalPaise: rows.reduce((n, r) => n + r.amountPaise, 0),
    bills: rows.slice(window.offset, window.offset + window.pageSize),
    window,
    /** Bills in the same dates and filters that Tally doesn't show the payment for. */
    unknownBills,
  };
}
