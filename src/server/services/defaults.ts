/**
 * First start (SPEC §3.5 and §3.7): fill the lender, brand and reward slab
 * lists with their defaults. Only lists that are still empty are filled, so
 * nothing the admin has changed is ever overwritten; entries can't be deleted,
 * only switched off, so a list that has been used never becomes empty again.
 */
import { count, sql } from "drizzle-orm";
import { DEFAULT_SLABS } from "@/lib/slabs";
import { SYSTEM_ACTOR } from "../actor";
import { auditMany, type AuditEntry } from "../audit";
import type { Db } from "../db";
import { brands, lenders, rewardSlabs } from "../db/schema";
import { SEED_BRAND_ALIASES, SEED_BRANDS, SEED_LENDER_ALIASES, SEED_LENDERS } from "./reference";

export type DefaultsLoaded = { lenders: number; brands: number; slabs: number };

export async function loadDefaultLists(db: Db): Promise<DefaultsLoaded> {
  return db.transaction(async (tx) => {
    // One start at a time, so two processes starting together can't both fill a list.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('mobile-ghar:default-lists'))`);
    const loaded: DefaultsLoaded = { lenders: 0, brands: 0, slabs: 0 };
    const entries: AuditEntry[] = [];

    for (const [kind, table, names, aliases] of [
      ["lender", lenders, SEED_LENDERS, SEED_LENDER_ALIASES],
      ["brand", brands, SEED_BRANDS, SEED_BRAND_ALIASES],
    ] as const) {
      const [row] = await tx.select({ n: count() }).from(table);
      if (row!.n > 0) continue;
      const added = await tx
        .insert(table)
        .values(names.map((name) => ({ name, aliases: aliases[name] ?? [] })))
        .returning({ id: table.id, name: table.name, aliases: table.aliases });
      for (const a of added) {
        entries.push({ action: `${kind}.added`, entity: kind, entityId: a.id, after: { name: a.name, active: true, ...(a.aliases.length ? { aliases: a.aliases } : {}) } });
      }
      loaded[kind === "lender" ? "lenders" : "brands"] = added.length;
    }

    const [slabRow] = await tx.select({ n: count() }).from(rewardSlabs);
    if (slabRow!.n === 0) {
      await tx.insert(rewardSlabs).values(DEFAULT_SLABS);
      const slabs = DEFAULT_SLABS.map((s) => ({ minPaise: s.minPaise, maxPaise: s.maxPaise, rewardPaise: s.rewardPaise }));
      entries.push({ action: "settings.updated", entity: "settings", entityId: "reward_slabs", before: { slabs: [] }, after: { slabs } });
      loaded.slabs = DEFAULT_SLABS.length;
    }

    await auditMany(tx, SYSTEM_ACTOR, entries);
    return loaded;
  });
}
