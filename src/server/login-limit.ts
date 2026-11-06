/**
 * Sign-in rate limits (SPEC §3.7), over a 15-minute window:
 * - 5 failures for a username from one network address;
 * - 20 failures for a username from anywhere (slows guessing from many addresses);
 * - 20 failures from one network address across usernames.
 * A successful sign-in, or the admin resetting the password, clears the
 * username's count. Check and record under a per-username lock (see the
 * sign-in action) so parallel requests can't skip the count.
 */
import { and, count, eq, gt, isNull, lt, max, type SQL } from "drizzle-orm";
import type { DbOrTx } from "./db";
import { loginAttempts } from "./db/schema";

export const LOGIN_WINDOW_MINUTES = 15;
export const MAX_FAILURES_PER_USERNAME_AND_IP = 5;
export const MAX_FAILURES_PER_USERNAME = 20;
export const MAX_FAILURES_PER_IP = 20;

export async function loginBlockedReason(
  db: DbOrTx,
  username: string,
  ip: string | null,
  now = new Date(),
): Promise<string | null> {
  const windowStart = new Date(now.getTime() - LOGIN_WINDOW_MINUTES * 60_000);
  const wait = `Wait ${LOGIN_WINDOW_MINUTES} minutes and try again, or ask the admin to reset the password.`;

  const [lastSuccess] = await db
    .select({ at: max(loginAttempts.createdAt) })
    .from(loginAttempts)
    .where(and(eq(loginAttempts.username, username), eq(loginAttempts.success, true)));
  const since = lastSuccess?.at && lastSuccess.at > windowStart ? lastSuccess.at : windowStart;
  const failuresFor = (extra?: SQL) =>
    db
      .select({ n: count() })
      .from(loginAttempts)
      .where(and(eq(loginAttempts.username, username), eq(loginAttempts.success, false), gt(loginAttempts.createdAt, since), extra));

  const [sameNetwork] = await failuresFor(ip ? eq(loginAttempts.ip, ip) : isNull(loginAttempts.ip));
  if ((sameNetwork?.n ?? 0) >= MAX_FAILURES_PER_USERNAME_AND_IP) return `Too many failed attempts for this username. ${wait}`;
  const [anywhere] = await failuresFor();
  if ((anywhere?.n ?? 0) >= MAX_FAILURES_PER_USERNAME) return `Too many failed attempts for this username. ${wait}`;

  if (ip) {
    const [byIp] = await db
      .select({ n: count() })
      .from(loginAttempts)
      .where(and(eq(loginAttempts.ip, ip), eq(loginAttempts.success, false), gt(loginAttempts.createdAt, windowStart)));
    if ((byIp?.n ?? 0) >= MAX_FAILURES_PER_IP) {
      return `Too many failed sign-in attempts from this network. Wait ${LOGIN_WINDOW_MINUTES} minutes and try again.`;
    }
  }
  return null;
}

export async function recordLoginAttempt(db: DbOrTx, username: string, ip: string | null, success: boolean) {
  await db.insert(loginAttempts).values({ username, ip, success });
}

/** After the admin resets a password, the old failures no longer count. */
export async function clearLoginFailures(db: DbOrTx, username: string) {
  await db.delete(loginAttempts).where(and(eq(loginAttempts.username, username), eq(loginAttempts.success, false)));
}

export async function pruneLoginAttempts(db: DbOrTx, olderThanDays = 7) {
  await db.delete(loginAttempts).where(lt(loginAttempts.createdAt, new Date(Date.now() - olderThanDays * 86_400_000)));
}
