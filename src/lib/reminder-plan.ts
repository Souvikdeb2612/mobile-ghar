/**
 * Spreads automatic EMI reminders so no day goes over the daily messaging
 * limit (docs/whatsapp.md, Pacing). Each reminder has a target day (due date
 * minus the reminder days). It may go out earlier but not later. Working back
 * from the furthest day, each day takes up to `capacityPerDay` reminders,
 * latest targets first; whatever is left must go today.
 *
 * Input: how many reminders are waiting per target day (targets before today
 * are folded into today). Output: how many to send today, per target day.
 */
import { addDays, type PlainDate } from "./dates";

export function planRemindersForToday(
  today: PlainDate,
  waitingByTarget: ReadonlyMap<PlainDate, number>,
  capacityPerDay: number,
): Map<PlainDate, number> {
  const remaining = new Map<PlainDate, number>();
  for (const [target, n] of waitingByTarget) {
    if (n <= 0) continue;
    const key = target < today ? today : target;
    remaining.set(key, (remaining.get(key) ?? 0) + n);
  }
  if (remaining.size === 0) return new Map();

  const targets = [...remaining.keys()].sort();
  const last = targets[targets.length - 1]!;
  const cap = Math.max(0, capacityPerDay);

  // Fill each future day, from the furthest back to tomorrow.
  for (let day = last; day > today; day = addDays(day, -1)) {
    let free = cap;
    for (let i = targets.length - 1; i >= 0 && free > 0; i--) {
      const target = targets[i]!;
      if (target < day) break;
      const left = remaining.get(target) ?? 0;
      const take = Math.min(left, free);
      remaining.set(target, left - take);
      free -= take;
    }
  }

  const sendToday = new Map<PlainDate, number>();
  for (const [target, n] of remaining) if (n > 0) sendToday.set(target, n);
  return sendToday;
}
