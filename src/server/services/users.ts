/** User accounts (SPEC §3.7): admin creates staff, resets passwords and deactivates users. */
import { randomUUID } from "node:crypto";
import { and, asc, count, eq, max, ne } from "drizzle-orm";
import { assertCan, type Actor } from "../actor";
import { audit, diff } from "../audit";
import type { Db, DbOrTx } from "../db";
import { accounts, sessions, users } from "../db/schema";
import { NotFoundError, UserError } from "../errors";
import { clearLoginFailures } from "../login-limit";
import { hashPassword, passwordProblem } from "../passwords";

export const USERNAME_PATTERN = /^[a-z0-9][a-z0-9._-]{2,31}$/;

export function normaliseUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

export function usernameProblem(username: string): string | null {
  if (!USERNAME_PATTERN.test(username)) {
    return "Use 3–32 lower-case letters, numbers, dots, dashes or underscores, starting with a letter or number.";
  }
  return null;
}

export type UserRow = {
  id: string;
  name: string;
  username: string;
  role: "admin" | "staff";
  active: boolean;
  createdAt: Date;
  lastSignInAt: Date | null;
};

export async function listUsers(db: DbOrTx): Promise<UserRow[]> {
  const lastSession = db
    .select({ userId: sessions.userId, at: max(sessions.createdAt).as("at") })
    .from(sessions)
    .groupBy(sessions.userId)
    .as("last_session");
  const rows = await db
    .select({
      id: users.id,
      name: users.name,
      username: users.username,
      role: users.role,
      active: users.active,
      createdAt: users.createdAt,
      lastSignInAt: lastSession.at,
    })
    .from(users)
    .leftJoin(lastSession, eq(lastSession.userId, users.id))
    .orderBy(asc(users.active), asc(users.name));
  return rows.map((r) => ({ ...r, lastSignInAt: r.lastSignInAt ? new Date(r.lastSignInAt) : null }));
}

export async function createUser(
  db: Db,
  actor: Actor,
  input: { name: string; username: string; password: string; role: "admin" | "staff" },
): Promise<string> {
  assertCan(actor, "manageSettings");
  const name = input.name.trim();
  const username = normaliseUsername(input.username);
  if (!name) throw new UserError("Enter the person's name.", "name");
  const uProblem = usernameProblem(username);
  if (uProblem) throw new UserError(uProblem, "username");
  const pProblem = passwordProblem(input.password);
  if (pProblem) throw new UserError(pProblem, "password");

  const passwordHash = await hashPassword(input.password);
  return db.transaction(async (tx) => {
    const [existing] = await tx.select({ id: users.id }).from(users).where(eq(users.username, username));
    if (existing) throw new UserError("That username is taken.", "username");
    const id = randomUUID();
    await tx.insert(users).values({
      id,
      name,
      email: `${username}@users.invalid`,
      username,
      displayUsername: username,
      role: input.role,
      active: true,
    });
    await tx.insert(accounts).values({
      id: randomUUID(),
      accountId: id,
      providerId: "credential",
      userId: id,
      password: passwordHash,
    });
    await audit(tx, actor, {
      action: "user.created",
      entity: "user",
      entityId: id,
      after: { name, username, role: input.role, active: true },
    });
    return id;
  });
}

async function lockUser(tx: DbOrTx, userId: string) {
  const [user] = await tx.select().from(users).where(eq(users.id, userId)).for("update");
  if (!user) throw new NotFoundError("That user doesn't exist.");
  return user;
}

async function otherActiveAdmins(tx: DbOrTx, userId: string): Promise<number> {
  // Lock admin rows so two admins can't remove each other at the same time.
  await tx.select({ id: users.id }).from(users).where(eq(users.role, "admin")).for("update");
  const [row] = await tx
    .select({ n: count() })
    .from(users)
    .where(and(eq(users.role, "admin"), eq(users.active, true), ne(users.id, userId)));
  return row?.n ?? 0;
}

export async function updateUser(
  db: Db,
  actor: Actor,
  userId: string,
  input: { name: string; role: "admin" | "staff" },
): Promise<void> {
  assertCan(actor, "manageSettings");
  const name = input.name.trim();
  if (!name) throw new UserError("Enter the person's name.", "name");
  await db.transaction(async (tx) => {
    const user = await lockUser(tx, userId);
    if (user.role === "admin" && input.role !== "admin" && (await otherActiveAdmins(tx, userId)) === 0) {
      throw new UserError("There must be at least one active admin.", "role");
    }
    const changes = diff({ name: user.name, role: user.role }, { name, role: input.role });
    if (!changes) return;
    await tx.update(users).set({ name, role: input.role }).where(eq(users.id, userId));
    await audit(tx, actor, { action: "user.updated", entity: "user", entityId: userId, ...changes });
  });
}

export async function resetPassword(db: Db, actor: Actor, userId: string, newPassword: string): Promise<void> {
  assertCan(actor, "manageSettings");
  const problem = passwordProblem(newPassword);
  if (problem) throw new UserError(problem, "password");
  const passwordHash = await hashPassword(newPassword);
  await db.transaction(async (tx) => {
    const user = await lockUser(tx, userId);
    const [account] = await tx
      .select({ id: accounts.id })
      .from(accounts)
      .where(and(eq(accounts.userId, userId), eq(accounts.providerId, "credential")));
    if (account) {
      await tx.update(accounts).set({ password: passwordHash }).where(eq(accounts.id, account.id));
    } else {
      await tx.insert(accounts).values({
        id: randomUUID(),
        accountId: userId,
        providerId: "credential",
        userId,
        password: passwordHash,
      });
    }
    // Sign the person out everywhere so the new password takes effect at once,
    // and let them sign in straight away even if they were locked out.
    if (userId !== actor.id) await tx.delete(sessions).where(eq(sessions.userId, userId));
    await clearLoginFailures(tx, user.username);
    await audit(tx, actor, {
      action: "user.password_reset",
      entity: "user",
      entityId: userId,
      after: { username: user.username, passwordChanged: true },
    });
  });
}

export async function setUserActive(db: Db, actor: Actor, userId: string, active: boolean): Promise<void> {
  assertCan(actor, "manageSettings");
  if (!active && userId === actor.id) throw new UserError("You can't deactivate your own account.");
  await db.transaction(async (tx) => {
    const user = await lockUser(tx, userId);
    if (user.active === active) return;
    if (!active && user.role === "admin" && (await otherActiveAdmins(tx, userId)) === 0) {
      throw new UserError("There must be at least one active admin.");
    }
    await tx.update(users).set({ active }).where(eq(users.id, userId));
    // Deactivation ends the person's sessions immediately (SPEC §3.7).
    if (!active) await tx.delete(sessions).where(eq(sessions.userId, userId));
    await audit(tx, actor, {
      action: active ? "user.reactivated" : "user.deactivated",
      entity: "user",
      entityId: userId,
      before: { active: user.active },
      after: { active },
    });
  });
}

export async function countUsers(db: DbOrTx): Promise<number> {
  const [row] = await db.select({ n: count() }).from(users);
  return row?.n ?? 0;
}

export async function userNames(db: DbOrTx): Promise<Array<{ id: string; name: string }>> {
  return db.select({ id: users.id, name: users.name }).from(users).orderBy(asc(users.name));
}
