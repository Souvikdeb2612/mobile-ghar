import { and, count, desc, eq, isNotNull } from "drizzle-orm";
import Link from "next/link";
import { PageHeader } from "@/components/page";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDateTime, formatPlainDate, todayIST } from "@/lib/dates";
import { getDb } from "@/server/db";
import { tallyJournals, tallyReceipts, tallySources, tallySupplierVouchers } from "@/server/db/schema";
import { requirePermission } from "@/server/session";
import { ConnectionForm, PurchaseStartForm } from "./form";

export const metadata = { title: "Tally sync" };

export default async function TallyPage() {
  await requirePermission("runImports");
  const db = getDb();
  const sources = await db.select({
    id: tallySources.id, company: tallySources.company, start: tallySources.startDate,
    purchaseStart: tallySources.purchaseStartDate,
    lastSync: tallySources.lastSyncAt, lastPurchaseSync: tallySources.lastPurchaseSyncAt,
    lastJournalSync: tallySources.lastJournalSyncAt, active: isNotNull(tallySources.tokenHash),
  }).from(tallySources).orderBy(tallySources.company);
  const companies = await Promise.all(sources.map(async (source) => {
    const scope = eq(tallyReceipts.sourceId, source.id);
    const purchaseScope = eq(tallySupplierVouchers.sourceId, source.id);
    const journalScope = eq(tallyJournals.sourceId, source.id);
    const [totals, issues, purchaseTotals, purchaseIssues, journalTotals, journalIssues] = await Promise.all([
      db.select({ status: tallyReceipts.status, n: count() }).from(tallyReceipts)
        .where(scope).groupBy(tallyReceipts.status),
      db.select({ id: tallyReceipts.id, bill: tallyReceipts.billNo, issue: tallyReceipts.issue, date: tallyReceipts.saleDate })
        .from(tallyReceipts).where(and(scope, eq(tallyReceipts.status, "review"))).orderBy(desc(tallyReceipts.updatedAt)),
      db.select({ status: tallySupplierVouchers.status, n: count() }).from(tallySupplierVouchers)
        .where(purchaseScope).groupBy(tallySupplierVouchers.status),
      db.select({ id: tallySupplierVouchers.id, bill: tallySupplierVouchers.voucherNo, issue: tallySupplierVouchers.issue })
        .from(tallySupplierVouchers).where(and(purchaseScope, eq(tallySupplierVouchers.status, "review")))
        .orderBy(desc(tallySupplierVouchers.updatedAt)).limit(25),
      db.select({ status: tallyJournals.status, n: count() }).from(tallyJournals)
        .where(journalScope).groupBy(tallyJournals.status),
      db.select({ id: tallyJournals.id, number: tallyJournals.voucherNo, date: tallyJournals.voucherDate, issue: tallyJournals.issue })
        .from(tallyJournals).where(and(journalScope, eq(tallyJournals.status, "review")))
        .orderBy(desc(tallyJournals.updatedAt)).limit(25),
    ]);
    return { ...source, totals: Object.fromEntries(totals.map((t) => [t.status, t.n])), issues, purchaseIssues, journalIssues,
      purchaseTotals: Object.fromEntries(purchaseTotals.map((t) => [t.status, t.n])),
      journalTotals: Object.fromEntries(journalTotals.map((t) => [t.status, t.n])) };
  }));
  return (
    <div className="space-y-5">
      <PageHeader title="Tally sync" back={{ href: "/imports", label: "Imports" }}
        description="Read sales, supplier purchases and payment journals from the shop’s Windows billing PC every five minutes."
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
              {!c.active ? "Disconnected" : c.lastSync ? "Last contact " + formatDateTime(c.lastSync) : "Waiting for billing PC"} · Sales from {formatPlainDate(c.start)} · Supplier purchases from {formatPlainDate(c.purchaseStart)}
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
            <p className="text-sm">
              <Link href="/reports?view=purchases" className="font-semibold text-primary underline-offset-4 hover:underline">Supplier purchases</Link>
              {" · "}{c.purchaseTotals.saved ?? 0} synced · {c.purchaseTotals.cancelled ?? 0} cancelled · {c.purchaseTotals.review ?? 0} need review
            </p>
            <p className="text-xs text-muted-foreground">{c.lastPurchaseSync ? "Purchase sync " + formatDateTime(c.lastPurchaseSync) : "Waiting for the first purchase sync"}</p>
            {c.purchaseIssues.length > 0 && <details>
              <summary className="cursor-pointer font-medium">Supplier vouchers to review</summary>
              <ul className="mt-3 divide-y text-sm">{c.purchaseIssues.map((i) => (
                <li key={i.id} className="py-2"><Link href={"/reports/purchases/" + i.id} className="font-semibold text-primary">{i.bill || "Open voucher"}</Link> · {i.issue}</li>
              ))}</ul>
            </details>}
            <p className="text-sm">
              <span className="font-semibold">Payment journals</span>
              {" · "}{c.journalTotals.saved ?? 0} synced · {c.journalTotals.cancelled ?? 0} cancelled · {c.journalTotals.review ?? 0} need review
            </p>
            <p className="text-xs text-muted-foreground">
              {c.lastJournalSync
                ? "Journal sync " + formatDateTime(c.lastJournalSync) + ". Customer pages show finance and cash from the journals that settle their ledger."
                : "Waiting for the first journal sync. Install the latest Windows connector on the billing PC."}
            </p>
            {c.journalIssues.length > 0 && <details>
              <summary className="cursor-pointer font-medium">Journals to review</summary>
              <ul className="mt-3 divide-y text-sm">{c.journalIssues.map((i) => (
                <li key={i.id} className="py-2">{i.date} · <strong>Journal {i.number || "without a number"}</strong> · {i.issue}</li>
              ))}</ul>
            </details>}
            <PurchaseStartForm id={c.id} start={c.purchaseStart} latest={c.start} />
            <ConnectionForm id={c.id} active={Boolean(c.active)} />
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
