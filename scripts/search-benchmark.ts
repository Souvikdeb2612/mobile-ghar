/**
 * Times the search box against the current database (SPEC §10 demo
 * checklist: under a second with 30,000 customers).
 *   npm run db:seed -- --customers=30000 && npx tsx scripts/search-benchmark.ts
 */
import { openScriptDb } from "./_db";
import { sql } from "drizzle-orm";
import { search } from "@/server/services/search";

async function main() {
  const { db, pool } = openScriptDb();
  const [counts] = (
    await db.execute<{ customers: number; purchases: number }>(
      sql`select (select count(*)::int from customers) as customers, (select count(*)::int from purchases) as purchases`,
    )
  ).rows;
  const [sample] = (
    await db.execute<{ mobile: string; imei1: string; bill_no: string; name: string }>(
      sql`select c.mobile, p.imei1, p.bill_no, c.name from purchases p join customers c on c.id = p.customer_id where p.imei1 is not null order by p.id desc limit 1`,
    )
  ).rows;
  if (!sample) throw new Error("No data. Run npm run db:seed first.");
  console.log(`Customers: ${counts!.customers.toLocaleString("en-IN")}, purchases: ${counts!.purchases.toLocaleString("en-IN")}`);
  const queries: Array<[string, string]> = [
    ["mobile", sample.mobile.slice(3)],
    ["IMEI", sample.imei1],
    ["bill number", sample.bill_no],
    ["name (partial)", sample.name.split(" ")[0]!.slice(0, 4)],
    ["name (no match)", "zzqx"],
  ];
  let worst = 0;
  for (const [label, q] of queries) {
    await search(db, q); // warm up
    const start = performance.now();
    const { results } = await search(db, q);
    const ms = performance.now() - start;
    worst = Math.max(worst, ms);
    console.log(`${label.padEnd(16)} ${String(results.length).padStart(3)} results  ${ms.toFixed(1)} ms`);
  }
  console.log(worst < 1000 ? `OK: slowest search ${worst.toFixed(1)} ms` : `SLOW: ${worst.toFixed(1)} ms`);
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
