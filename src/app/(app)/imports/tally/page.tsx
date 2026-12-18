import { and, count, desc, eq, isNotNull } from "drizzle-orm";
import { PageHeader } from "@/components/page";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDateTime, todayIST } from "@/lib/dates";
import { getDb } from "@/server/db";
import { tallyReceipts, tallySources } from "@/server/db/schema";
import { requirePermission } from "@/server/session";
import { ConnectionForm } from "./form";

export const metadata = { title: "Tally sync" };

export default async function TallyPage() {
  await requirePermission("runImports");
  const db = getDb();
  const sources = await db.select({
    id: tallySources.id, company: tallySources.company, start: tallySources.startDate,
    lastSync: tallySources.lastSyncAt, active: isNotNull(tallySources.tokenHash),
  }).from(tallySources).orderBy(tallySources.company);
  const companies = await Promise.all(sources.map(async (source) => {
    const scope = eq(tallyReceipts.sourceId, source.id);
    const totals = await db.select({ status: tallyReceipts.status, n: count() }).from(tallyReceipts)
      .where(scope).groupBy(tallyReceipts.status);
    const issues = await db.select({ id: tallyReceipts.id, bill: tallyReceipts.billNo, issue: tallyReceipts.issue, date: tallyReceipts.saleDate })
      .from(tallyReceipts).where(and(scope, eq(tallyReceipts.status, "review"))).orderBy(desc(tallyReceipts.updatedAt));
    return { ...source, totals: Object.fromEntries(totals.map((t) => [t.status, t.n])), issues };
  }));
  return (
    <div className="space-y-5">
      <PageHeader title="Tally sync" back={{ href: "/imports", label: "Imports" }}
        description="Read sales from the shop’s Windows billing PC every five minutes. Tally stays unchanged."
        actions={<a className={buttonVariants()} href="/imports/tally/download" download>Download Windows connector</a>} />
      <Card>
        <CardHeader>
          <CardTitle>Connect a company</CardTitle>
          <CardDescription>Open the company in TallyPrime with its HTTP server on port 9000. Create a key below, open the connector on that PC, paste the key and select Connect. Sales start syncing immediately. Repeat for each company.</CardDescription>
        </CardHeader>
        <CardContent><ConnectionForm today={todayIST()} /></CardContent>
      </Card>
      {companies.map((c) => (
        <Card key={c.id}>
          <CardHeader>
            <CardTitle>{c.company}</CardTitle>
            <CardDescription>
              {!c.active ? "Disconnected" : c.lastSync ? "Last contact " + formatDateTime(c.lastSync) : "Waiting for billing PC"} · Sales from {c.start}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm">{c.totals.saved ?? 0} synced · {c.totals.cancelled ?? 0} cancelled · {c.issues.length} need review</p>
            {c.issues.length > 0 && <details>
              <summary className="cursor-pointer font-medium">Bills to review</summary>
              <ul className="mt-3 divide-y text-sm">{c.issues.map((i) => (
                <li key={i.id} className="py-2">{i.date} · <strong>{i.bill}</strong> · {i.issue}</li>
              ))}</ul>
            </details>}
            <ConnectionForm id={c.id} active={Boolean(c.active)} />
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
