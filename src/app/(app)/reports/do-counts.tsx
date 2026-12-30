import { between } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb } from "@/server/db";
import { settings } from "@/server/db/schema";
import { requirePermission } from "@/server/session";
import { parseMonthlyCounts } from "@/lib/do-summary";
import { formatDateTime } from "@/lib/dates";

const prefix = "reports.bajaj.silchar.";
async function save(data: FormData) {
  "use server";
  const user = await requirePermission("runImports");
  const csv = String(data.get("counts") ?? "").trim();
  const rows = parseMonthlyCounts(csv);
  const key = prefix + rows[0]!.date.slice(0,7);
  const value = {csv};
  await getDb().insert(settings).values({key,value,updatedBy:user.id})
    .onConflictDoUpdate({target:settings.key,set:{value,updatedBy:user.id,updatedAt:new Date()}});
  revalidatePath("/reports");
}

export async function DoCounts({from,to}:{from:string;to:string}) {
  await requirePermission("viewReports");
  const months = await getDb().select().from(settings)
    .where(between(settings.key,prefix+from.slice(0,7),prefix+to.slice(0,7))).orderBy(settings.key);
  return <section className="panel space-y-3 p-4">
    <h3 className="font-semibold">Bajaj Finance · Silchar · Delivery orders</h3>
    <p className="text-sm text-muted-foreground">Imported snapshot by DO date, independent of bill filters. EMI Care matches are included in Gmail orders. No amounts are added to Tally.</p>
    {!months.length && <p>No snapshot for these dates.</p>}
    {months.map(m=>{
      const rows=parseMonthlyCounts((m.value as {csv:string}).csv).filter(x=>x.date>=from && x.date<=to);
      const total=rows.reduce((s,x)=>({gmail:s.gmail+x.gmail,cases:s.cases+x.cases,pending:s.pending+x.pending}),{gmail:0,cases:0,pending:0});
      const matched=total.cases+total.pending;
      return <div key={m.key} className="space-y-2">
        <p className="text-xs">{m.key.slice(-7)} · Updated {formatDateTime(m.updatedAt)}</p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {[["Gmail DOs",total.gmail],["Matched in EMI Care",matched],["Unmatched DOs",total.gmail-matched]].map(([title,n])=>
            <div key={title} className="rounded-lg bg-muted p-3 text-sm">{title}<strong className="block text-xl">{n}</strong></div>)}
        </div>
        <p>{total.cases} completed cases · {total.pending} pending entries</p>
        <details><summary className="cursor-pointer text-sm font-semibold">Daily breakdown</summary>
          <div className="overflow-auto"><table className="w-full text-right text-sm tabular-nums"><thead><tr>{["DO date","Gmail","Cases","Pending","Unmatched"].map(t=><th className="p-2" key={t}>{t}</th>)}</tr></thead>
          <tbody>{rows.map(r=><tr key={r.date} className="border-t"><td className="whitespace-nowrap p-2">{r.date}</td><td>{r.gmail}</td><td>{r.cases}</td><td>{r.pending}</td><td>{r.gmail-r.cases-r.pending}</td></tr>)}</tbody></table></div>
        </details>
      </div>;
    })}
    <details><summary className="cursor-pointer text-sm">Update monthly DO counts</summary>
      <form action={save} className="space-y-2 py-2 text-sm">
        <p>Full month in date order, including zero days. One line per day: YYYY-MM-DD,Gmail,completed,pending. Replaces that month only.</p>
        <textarea name="counts" required aria-label="Monthly DO counts" maxLength={1500} className="block w-full rounded border p-2" rows={5}/>
        <button className="rounded bg-primary px-3 py-2 text-primary-foreground">Save monthly counts</button>
      </form>
    </details>
  </section>;
}
