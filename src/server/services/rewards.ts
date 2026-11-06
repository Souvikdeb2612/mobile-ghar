/** Reward slabs (SPEC §3.5): admin edits them; removed slabs are switched off, not deleted. */
import { asc, eq } from "drizzle-orm";
import { slabProblems, type Slab } from "@/lib/slabs";
import { assertCan, type Actor } from "../actor";
import { audit } from "../audit";
import type { Db, DbOrTx } from "../db";
import { rewardSlabs } from "../db/schema";
import { UserError } from "../errors";

export async function listSlabs(db: DbOrTx) {
  return db.select().from(rewardSlabs).orderBy(asc(rewardSlabs.active), asc(rewardSlabs.minPaise));
}

type SlabInput = { id?: number; minPaise: number; maxPaise: number | null; rewardPaise: number };

const view = (s: Pick<Slab, "minPaise" | "maxPaise" | "rewardPaise">) => ({ minPaise: s.minPaise, maxPaise: s.maxPaise, rewardPaise: s.rewardPaise });

export async function saveSlabs(db: Db, actor: Actor, rows: SlabInput[]): Promise<void> {
  assertCan(actor, "manageSettings");
  for (const r of rows) {
    if (r.minPaise < 0 || r.rewardPaise <= 0 || (r.maxPaise !== null && r.maxPaise < r.minPaise)) {
      throw new UserError("Each slab needs a 'from' amount, a 'to' amount that isn't smaller, and a voucher amount.");
    }
  }
  const problems = slabProblems(rows.map((r) => ({ ...r, active: true })));
  if (problems.length) throw new UserError(problems[0]!);

  await db.transaction(async (tx) => {
    const existing = await tx.select().from(rewardSlabs).for("update");
    const before = existing.filter((s) => s.active).map(view);
    const keep = new Set<number>();
    for (const r of rows) {
      const match = r.id ? existing.find((e) => e.id === r.id) : undefined;
      if (match) {
        keep.add(match.id);
        await tx.update(rewardSlabs).set({ minPaise: r.minPaise, maxPaise: r.maxPaise, rewardPaise: r.rewardPaise, active: true }).where(eq(rewardSlabs.id, match.id));
      } else {
        await tx.insert(rewardSlabs).values({ minPaise: r.minPaise, maxPaise: r.maxPaise, rewardPaise: r.rewardPaise, active: true });
      }
    }
    for (const e of existing) {
      if (e.active && !keep.has(e.id)) await tx.update(rewardSlabs).set({ active: false }).where(eq(rewardSlabs.id, e.id));
    }
    const after = rows.map(view).sort((a, b) => a.minPaise - b.minPaise);
    if (JSON.stringify(before.sort((a, b) => a.minPaise - b.minPaise)) !== JSON.stringify(after)) {
      await audit(tx, actor, { action: "settings.updated", entity: "settings", entityId: "reward_slabs", before: { slabs: before }, after: { slabs: after } });
    }
  });
}
