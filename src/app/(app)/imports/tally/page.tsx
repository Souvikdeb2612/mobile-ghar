import {Scan} from "../../reports/ledger/scan";
import { and, count, desc, eq, isNotNull } from "drizzle-orm";
import Link from "next/link";
import { PageHeader, Pagination, withParams } from "@/components/page";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { diffDays, formatDateTime, formatPlainDate, todayIST } from "@/lib/dates";
import { supplierReviewReason } from "@/lib/supplier-review";
import { getDb } from "@/server/db";
import { tallyJournals, tallyReceipts, tallySources, tallySupplierVouchers } from "@/server/db/schema";
import { requirePermission } from "@/server/session";
import { REVIEW_PER_PAGE, reviewBills, reviewGroups } from "@/server/tally/review";
import { ConnectionForm, PurchaseStartForm, SalesStartForm } from "./form";

export const metadata = { title: "Tally sync" };

const monthName = (month: string) => formatPlainDate(month + "-01").replace(/^\d+ /, "");
const str = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);

export default async function TallyPage({ searchParams }: PageProps<"/imports/tally">) {
  await requirePermission("runImports");
  const sp = await searchParams;
  const params = { company: str(sp.company), reason: str(sp.reason), month: str(sp.month) };
  const page = Math.max(1, Math.trunc(Number(sp.page)) || 1);
  const today = todayIST();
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
    const forReview = { id: source.id, startDate: source.start };
    const showingPurchases = str(sp.supplier) === String(source.id);
    const [totals, groups, purchaseTotals, journalTotals, journalIssues] = await Promise.all([
      db.select({ status: tallyReceipts.status, n: count() }).from(tallyReceipts)
        .where(scope).groupBy(tallyReceipts.status),
      reviewGroups(db, forReview),
      db.select({ status: tallySupplierVouchers.status, n: count() }).from(tallySupplierVouchers)
        .where(purchaseScope).groupBy(tallySupplierVouchers.status),
      db.select({ status: tallyJournals.status, n: count() }).from(tallyJournals)
        .where(journalScope).groupBy(tallyJournals.status),
      db.select({ id: tallyJournals.id, number: tallyJournals.voucherNo, date: tallyJournals.voucherDate, issue: tallyJournals.issue })
        .from(tallyJournals).where(and(journalScope, eq(tallyJournals.status, "review")))
        .orderBy(desc(tallyJournals.updatedAt)).limit(25),
    ]);
    const purchaseCount = purchaseTotals.find((row) => row.status === "review")?.n ?? 0;
    const purchasePage = showingPurchases ? Math.min(page, Math.max(1, Math.ceil(purchaseCount / REVIEW_PER_PAGE))) : 1;
    const purchaseIssues = purchaseCount ? await db.select({
      id: tallySupplierVouchers.id, bill: tallySupplierVouchers.voucherNo, issue: tallySupplierVouchers.issue,
      date: tallySupplierVouchers.voucherDate, items: tallySupplierVouchers.items,
    }).from(tallySupplierVouchers).where(and(purchaseScope, eq(tallySupplierVouchers.status, "review")))
      .orderBy(desc(tallySupplierVouchers.voucherDate), desc(tallySupplierVouchers.id))
      .limit(REVIEW_PER_PAGE).offset((purchasePage - 1) * REVIEW_PER_PAGE) : [];
    // The reason and month opened from this company's list, if they still have bills.
    const chosen = params.company === String(source.id) ? groups.find((g) => g.reason === params.reason) : undefined;
    const month = chosen?.months.find((m) => m.month === params.month);
    const open = chosen && month
      ? { reason: chosen.reason, ...month, bills: await reviewBills(db, forReview, chosen.reason, month.month, page) }
      : null;
    return { ...source, totals: Object.fromEntries(totals.map((t) => [t.status, t.n])), groups, open,
      held: groups.reduce((n, g) => n + g.total, 0), purchaseIssues, showingPurchases, purchasePage, purchaseCount, journalIssues,
      purchaseTotals: Object.fromEntries(purchaseTotals.map((t) => [t.status, t.n])),
      journalTotals: Object.fromEntries(journalTotals.map((t) => [t.status, t.n])) };
  }));
  return (
    <div className="space-y-5">
      <PageHeader title="Tally sync" back={{ href: "/imports", label: "Imports" }}
        description="Read sales, supplier purchases and payment journals from the shop’s Windows billing PC every five minutes."
        actions={<a className={buttonVariants()} href="/imports/tally/download" download>Download Windows connector</a>} />
      <Scan/>
      <Card>
        <CardHeader>
          <CardTitle>Connect a company</CardTitle>
          <CardDescription>Open the company in TallyPrime with its HTTP server on port 9000. Create a key below, open the connector on that PC, paste the key and select Connect. Sales start syncing immediately. Repeat for each company.</CardDescription>
        </CardHeader>
        <CardContent><ConnectionForm today={today} /></CardContent>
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
            <p className="text-sm">{c.totals.saved ?? 0} synced · {c.totals.cancelled ?? 0} cancelled · {c.held} need review</p>
            {c.held > 0 && <details id={"review-" + c.id} open={Boolean(c.open)} className="scroll-mt-20">
              <summary className="cursor-pointer font-medium">Bills to review</summary>
              <p className="mt-2 text-sm text-muted-foreground">Choose a month to see its bills. A bill clears by itself once it&apos;s corrected and the billing PC reads its day again.</p>
              <ul className="mt-3 divide-y text-sm">{c.groups.map((g) => (
                <li key={g.reason} className="space-y-2 py-3">
                  <p><strong>{g.total.toLocaleString("en-IN")}</strong> · {g.reason}</p>
                  <div className="flex flex-wrap gap-2">{g.months.map((m) => {
                    const current = c.open?.reason === g.reason && c.open.month === m.month;
                    return <Link key={m.month} aria-current={current ? "true" : undefined} scroll={false}
                      className={buttonVariants({ variant: current ? "secondary" : "outline", size: "sm" })}
                      href={withParams("/imports/tally", {}, { company: c.id, reason: g.reason, month: m.month })}>
                      {monthName(m.month)} ({m.n.toLocaleString("en-IN")})
                    </Link>;
                  })}</div>
                  {c.open?.reason === g.reason && <div className="rounded-lg border p-3">
                    <p className="font-medium">{monthName(c.open.month)}</p>
                    <ul className="mt-1 divide-y">{c.open.bills.map((b) => (
                      <li key={b.id} className="flex flex-wrap justify-between gap-x-4 py-2"><strong className="break-all">{b.bill}</strong><span>{formatPlainDate(b.date)}</span></li>
                    ))}</ul>
                    <Pagination page={page} pageSize={REVIEW_PER_PAGE} total={c.open.n}
                      href={(p) => withParams("/imports/tally", params, { page: p }) + "#review-" + c.id} />
                  </div>}
                </li>
              ))}</ul>
            </details>}
            <p className="text-sm">
              <Link href="/reports?view=purchases" className="font-semibold text-primary underline-offset-4 hover:underline">Supplier purchases</Link>
              {" · "}{c.purchaseTotals.saved ?? 0} synced · {c.purchaseTotals.cancelled ?? 0} cancelled · {c.purchaseTotals.review ?? 0} need review
            </p>
            <p className="text-xs text-muted-foreground">{c.lastPurchaseSync ? "Purchase sync " + formatDateTime(c.lastPurchaseSync) : "Waiting for the first purchase sync"}</p>
            {c.purchaseIssues.length > 0 && <details id={"supplier-" + c.id} open={c.showingPurchases} className="scroll-mt-20">
              <summary className="cursor-pointer font-medium">Supplier vouchers to review</summary>
              <ul className="mt-3 divide-y text-sm">{c.purchaseIssues.map((i) => (
                <li key={i.id} className="py-2"><Link href={"/reports/purchases/" + i.id} className="font-semibold text-primary">{i.bill || "Open voucher"}</Link> · {formatPlainDate(i.date)} · {supplierReviewReason(i.issue, i.items)}</li>
              ))}</ul>
              <Pagination page={c.purchasePage} pageSize={REVIEW_PER_PAGE} total={c.purchaseCount}
                href={(p) => withParams("/imports/tally", {}, { supplier: c.id, page: p }) + "#supplier-" + c.id} />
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
            <div className="grid gap-5 border-t pt-4 md:grid-cols-2">
              <SalesStartForm key={"sales-" + c.start} id={c.id} start={c.start} today={today}
                hours={Math.max(1, Math.ceil((diffDays(c.purchaseStart, today) * 5) / 60))} />
              <PurchaseStartForm key={"purchases-" + c.purchaseStart + c.start} id={c.id} start={c.purchaseStart} latest={c.start} />
            </div>
            <ConnectionForm id={c.id} active={Boolean(c.active)} />
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
