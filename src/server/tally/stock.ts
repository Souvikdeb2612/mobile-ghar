import { sql } from "drizzle-orm";
import { z } from "zod";
import { todayIST } from "@/lib/dates";
import type { Db } from "../db";
import { UserError } from "../errors";

const item = z.strictObject({
  name: z.string().trim().min(1).max(500),
  group: z.string().max(400),
  unit: z.string().max(80),
  qty: z.number().min(-1e8).max(1e8),
  value: z.number().nonnegative().max(1e12).nullable(),
});
export type StockItem = z.infer<typeof item>;
const snapshot = z.strictObject({
  company: z.string(),
  asOf: z.iso.date(),
  stock: z.array(item).max(12000),
});

export async function storeStock(
  db: Db,
  source: { id: number; company: string; tokenHash: string | null },
  payload: unknown,
) {
  const issue = z
    .strictObject({
      company: z.literal(source.company),
      stockIssue: z.enum([
        "company",
        "names",
        "units",
        "empty",
        "upload",
        "export",
      ]),
    })
    .safeParse(payload);
  if (issue.success) {
    const saved =
      await db.execute(sql`INSERT INTO tally_stock_health(source_id,issue)
      SELECT id,${issue.data.stockIssue} FROM tally_sources WHERE id=${source.id} AND company=${source.company} AND token_hash=${source.tokenHash} FOR UPDATE
      ON CONFLICT(source_id) DO UPDATE SET issue=excluded.issue, checked_at=now() RETURNING source_id`);
    return saved.rowCount ? { received: true } : null;
  }
  const parsed = snapshot.safeParse(payload);
  if (
    !parsed.success ||
    parsed.data.company !== source.company ||
    parsed.data.asOf !== todayIST() ||
    new Set(parsed.data.stock.map((i) => i.name)).size !==
      parsed.data.stock.length
  )
    throw new UserError("Invalid stock snapshot");
  const { stock, asOf } = parsed.data;
  const result =
    await db.execute(sql`INSERT INTO tally_stock(source_id,as_of,items)
 SELECT id, ${asOf}::date, ${JSON.stringify(stock)}::jsonb FROM tally_sources
 WHERE id=${source.id} AND company=${source.company} AND token_hash=${source.tokenHash} FOR UPDATE
 ON CONFLICT(source_id) DO UPDATE SET as_of=excluded.as_of, items=excluded.items, synced_at=now()
 RETURNING source_id`);
  return result.rowCount ? { items: stock.length } : null;
}
