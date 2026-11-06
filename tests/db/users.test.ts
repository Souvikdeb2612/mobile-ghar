import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { accounts, sessions, users } from "@/server/db/schema";
import { loginBlockedReason, recordLoginAttempt } from "@/server/login-limit";
import { verifyPassword } from "@/server/passwords";
import { createUser, resetPassword, setUserActive, updateUser } from "@/server/services/users";
import { freshDatabase, type TestContext } from "../support/db";

let t: TestContext;
beforeAll(async () => {
  t = await freshDatabase();
});
afterAll(() => t.close());

describe("users (SPEC §3.7)", () => {
  it("creates staff with an argon2id password, staff can't create users", async () => {
    const id = await createUser(t.db, t.admin, { name: "Counter One", username: "Counter1", password: "a-long-password", role: "staff" });
    const [u] = await t.db.select().from(users).where(eq(users.id, id));
    expect(u!.username).toBe("counter1");
    const [acct] = await t.db.select().from(accounts).where(eq(accounts.userId, id));
    expect(acct!.password).toMatch(/^\$argon2id\$/);
    expect(await verifyPassword(acct!.password!, "a-long-password")).toBe(true);
    await expect(createUser(t.db, t.staff, { name: "X", username: "xx1", password: "a-long-password", role: "admin" })).rejects.toThrow(/permission/);
    await expect(createUser(t.db, t.admin, { name: "Y", username: "yy1", password: "short", role: "staff" })).rejects.toThrow(/10 characters/);
  });

  it("deactivating ends the person's sessions at once", async () => {
    const id = await createUser(t.db, t.admin, { name: "Counter Two", username: "counter2", password: "a-long-password", role: "staff" });
    await t.db.insert(sessions).values({ id: randomUUID(), token: randomUUID(), userId: id, expiresAt: new Date(Date.now() + 86_400_000) });
    await setUserActive(t.db, t.admin, id, false);
    expect(await t.db.select().from(sessions).where(eq(sessions.userId, id))).toHaveLength(0);
    await resetPassword(t.db, t.admin, id, "another-long-password");
  });

  it("always keeps an active admin", async () => {
    await expect(setUserActive(t.db, t.admin, t.admin.id!, false)).rejects.toThrow(/your own account/);
    await expect(updateUser(t.db, t.admin, t.admin.id!, { name: "Test Admin", role: "staff" })).rejects.toThrow(/at least one active admin/);
  });
});

describe("sign-in rate limits", () => {
  it("blocks after five failures from one address or twenty from anywhere, and clears after a success", async () => {
    for (let i = 0; i < 5; i++) await recordLoginAttempt(t.db, "victim", "10.0.0.1", false);
    expect(await loginBlockedReason(t.db, "victim", "10.0.0.1")).toMatch(/Too many failed attempts/);
    expect(await loginBlockedReason(t.db, "victim", "10.0.0.2")).toBeNull();
    for (let i = 0; i < 15; i++) await recordLoginAttempt(t.db, "victim", `10.0.1.${i}`, false);
    expect(await loginBlockedReason(t.db, "victim", "10.0.0.2")).toMatch(/Too many failed attempts/);
    await recordLoginAttempt(t.db, "victim", "10.0.0.2", true);
    expect(await loginBlockedReason(t.db, "victim", "10.0.0.2")).toBeNull();
  });
});

describe("sign-in limits after review", () => {
  it("limits per username and network, and a password reset clears the lockout", async () => {
    const id = await createUser(t.db, t.admin, { name: "Locked", username: "locked1", password: "a-long-password", role: "staff" });
    for (let i = 0; i < 5; i++) await recordLoginAttempt(t.db, "locked1", "203.0.113.9", false);
    expect(await loginBlockedReason(t.db, "locked1", "203.0.113.9")).toMatch(/Too many/);
    // Five failures from an attacker's address don't lock the shop out.
    expect(await loginBlockedReason(t.db, "locked1", "198.51.100.4")).toBeNull();
    await resetPassword(t.db, t.admin, id, "a-new-long-password");
    expect(await loginBlockedReason(t.db, "locked1", "203.0.113.9")).toBeNull();
  });
});
