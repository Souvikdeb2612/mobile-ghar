/** Dashboard figures (SPEC §3.1). Each one links to the list it was counted from. */
import { startOfMonthIST, todayIST } from "@/lib/dates";
import type { DbOrTx } from "../db";
import { getSetting } from "../settings";
import { countEmisDueThisWeek } from "./emis";
import { monthMessageStats } from "./messages";
import { voucherCounts } from "./vouchers";

export async function dashboardFigures(db: DbOrTx, now = new Date()) {
  const today = todayIST(now);
  const [emisDueThisWeek, messages, vouchers, messaging] = await Promise.all([
    countEmisDueThisWeek(db, today),
    monthMessageStats(db, now),
    voucherCounts(db, startOfMonthIST(now), today),
    getSetting(db, "messaging"),
  ]);
  return { today, emisDueThisWeek, messages, vouchers, offerCapPaise: messaging.monthlyOfferCapPaise };
}
