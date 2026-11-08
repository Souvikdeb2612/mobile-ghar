import { asc, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_SLABS } from "@/lib/slabs";
import { auditLog, brands, lenders, rewardSlabs } from "@/server/db/schema";
import { loadDefaultLists } from "@/server/services/defaults";
import { SEED_BRANDS, SEED_LENDERS } from "@/server/services/reference";
import { freshDatabase, type TestContext } from "../support/db";

let t: TestContext;
beforeAll(async () => {
  t = await freshDatabase();
});
afterAll(() => t.close());

// Sorted here rather than by the database, whose collation differs between hosts.
const lenderNames = async () => (await t.db.select({ name: lenders.name }).from(lenders)).map((r) => r.name).sort();
const brandNames = async () => (await t.db.select({ name: brands.name }).from(brands)).map((r) => r.name).sort();

describe("default lists on first start (SPEC §3.5, §3.7)", () => {
  it("leaves lists that already have entries alone", async () => {
    // The test database starts with two lenders, two brands and the default slabs.
    expect(await loadDefaultLists(t.db)).toEqual({ lenders: 0, brands: 0, slabs: 0 });
    expect(await lenderNames()).toEqual(["Bajaj Finance", "HDB Financial Services"]);
  });

  it("fills empty lists with the defaults and records them in the activity log", async () => {
    await t.db.execute(sql`truncate lenders, brands, reward_slabs restart identity cascade`);

    expect(await loadDefaultLists(t.db)).toEqual({ lenders: SEED_LENDERS.length, brands: SEED_BRANDS.length, slabs: DEFAULT_SLABS.length });
    expect(await lenderNames()).toEqual([...SEED_LENDERS].sort());
    expect(await brandNames()).toEqual([...SEED_BRANDS].sort());
    // Other names come with the defaults, so a Tally register imports without setup.
    const [samsung] = await t.db.select().from(brands).where(eq(brands.name, "Samsung"));
    expect(samsung!.aliases).toEqual(["SM-", "Galaxy"]);
    const [tvs] = await t.db.select().from(lenders).where(eq(lenders.name, "TVS Credit"));
    expect(tvs!.aliases).toContain("TVS Finance");
    const slabs = await t.db.select().from(rewardSlabs).orderBy(asc(rewardSlabs.minPaise));
    expect(slabs.map(({ minPaise, maxPaise, rewardPaise, active }) => ({ minPaise, maxPaise, rewardPaise, active }))).toEqual(DEFAULT_SLABS);

    const logged = await t.db.select().from(auditLog);
    expect(logged.filter((l) => l.action === "lender.added")).toHaveLength(SEED_LENDERS.length);
    expect(logged.filter((l) => l.action === "brand.added")).toHaveLength(SEED_BRANDS.length);
    const slabLog = logged.filter((l) => l.entityId === "reward_slabs");
    expect(slabLog).toHaveLength(1);
    expect(logged.every((l) => l.actorId === null)).toBe(true);
  });

  it("does nothing on later starts, and refills only a list that is empty", async () => {
    expect(await loadDefaultLists(t.db)).toEqual({ lenders: 0, brands: 0, slabs: 0 });

    await t.db.execute(sql`truncate brands restart identity cascade`);
    expect(await loadDefaultLists(t.db)).toEqual({ lenders: 0, brands: SEED_BRANDS.length, slabs: 0 });
    expect(await t.db.$count(lenders)).toBe(SEED_LENDERS.length);
    expect(await t.db.$count(rewardSlabs)).toBe(DEFAULT_SLABS.length);
    expect(await t.db.$count(auditLog, eq(auditLog.action, "brand.added"))).toBe(SEED_BRANDS.length * 2);
  });
});
