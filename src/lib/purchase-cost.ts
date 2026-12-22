/**
 * Purchase cost of sold phones, matched by IMEI to saved supplier purchase
 * vouchers from Tally (docs/decisions.md, 2026-12-22).
 *
 * Recorded sale amounts include GST (they are shares of the bill's gross
 * total), so a phone's cost is its share of the supplier invoice total, which
 * also includes GST. A voucher without an invoice total, or with an item whose
 * value or quantity is missing, costs nothing: mixing bases would misstate profit.
 */

export type CostVoucher = {
  id: number;
  voucherDate: string;
  invoicePaise: number | null;
  items: Array<{ quantity: number | null; amountPaise: number | null; imeis: string[] }>;
};

export type UnitCost = { voucherId: number; voucherDate: string; costPaise: number };

/** Each IMEI's unit costs, newest voucher first. */
export function unitCostsByImei(vouchers: CostVoucher[]): Map<string, UnitCost[]> {
  const byImei = new Map<string, UnitCost[]>();
  for (const voucher of vouchers) {
    const { invoicePaise, items } = voucher;
    if (invoicePaise === null || invoicePaise < 0 || items.length === 0) continue;
    if (items.some((item) => item.amountPaise === null || !item.quantity || item.quantity <= 0)) continue;
    const itemsTotal = items.reduce((total, item) => total + item.amountPaise!, 0);
    if (itemsTotal <= 0) continue;
    for (const item of items) {
      if (item.imeis.length === 0) continue;
      const costPaise = Math.round((item.amountPaise! * invoicePaise) / itemsTotal / item.quantity!);
      for (const imei of new Set(item.imeis)) {
        const list = byImei.get(imei) ?? [];
        list.push({ voucherId: voucher.id, voucherDate: voucher.voucherDate, costPaise });
        byImei.set(imei, list);
      }
    }
  }
  for (const list of byImei.values()) {
    list.sort((a, b) => b.voucherDate.localeCompare(a.voucherDate) || b.voucherId - a.voucherId);
  }
  return byImei;
}

export type CostSale = { date: string; imei1: string | null; imei2: string | null };

/** The cost from the newest voucher dated on or before the sale, or null when none matches. */
export function saleCost(sale: CostSale, costs: Map<string, UnitCost[]>): UnitCost | null {
  let best: UnitCost | null = null;
  for (const imei of [sale.imei1, sale.imei2]) {
    if (!imei) continue;
    const match = costs.get(imei)?.find((cost) => cost.voucherDate <= sale.date);
    if (match && (!best || match.voucherDate > best.voucherDate
      || (match.voucherDate === best.voucherDate && match.voucherId > best.voucherId))) best = match;
  }
  return best;
}

export type CostTotals = { costedPieces: number; costPaise: number; costedSalesPaise: number; profitPaise: number };

/** Totals over the sales that have a matched cost. Profit counts only those sales. */
export function costTotals(sales: Array<CostSale & { amountPaise: number }>, costs: Map<string, UnitCost[]>): CostTotals {
  const totals = { costedPieces: 0, costPaise: 0, costedSalesPaise: 0, profitPaise: 0 };
  for (const sale of sales) {
    const cost = saleCost(sale, costs);
    if (!cost) continue;
    totals.costedPieces++;
    totals.costPaise += cost.costPaise;
    totals.costedSalesPaise += sale.amountPaise;
  }
  totals.profitPaise = totals.costedSalesPaise - totals.costPaise;
  return totals;
}
