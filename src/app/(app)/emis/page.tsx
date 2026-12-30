import { Search } from "lucide-react";
import Form from "next/form";
import Link from "next/link";
import { EmptyState, FilterDisclosure, LinkTabs, ListRow, ListTable, PageHeader, Pagination, withParams } from "@/components/page";
import { DueBadge } from "@/components/status";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input, Label, NativeSelect } from "@/components/ui/input";
import { customerLabel } from "@/lib/customer-name";
import { addDays, formatPlainDate, formatRelativeDay, isPlainDate, todayIST } from "@/lib/dates";
import { balancePaise } from "@/lib/emi";
import { formatPaise } from "@/lib/money";
import { formatMobile } from "@/lib/phone";
import { getDb } from "@/server/db";
import { listEmiPlans, listFinanceWithoutPlan, type EmiView } from "@/server/services/emis";
import { listEntries } from "@/server/services/reference";
import { requirePermission } from "@/server/session";

export const metadata = { title: "EMI Care" };

const careUrl = "https://mobile-ghar-emi-care.dasbivash55.chatgpt.site/";

function LiveCare() {
  return (
    <section aria-label="EMI Care" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">EMI Care</h1>
        <div className="flex flex-wrap gap-2">
          <Link href="/emis?view=week" className={buttonVariants({ variant: "outline" })}>Tally plans</Link>
          <a href={careUrl} referrerPolicy="no-referrer" className={buttonVariants()}>Open full screen</a>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        If sign-in is blocked or the page stays blank, open full screen and sign in with your EMI Care account.
      </p>
      <iframe
        title="Mobile Ghar EMI Care"
        src={careUrl}
        referrerPolicy="no-referrer"
        className="block h-[calc(100dvh-16rem)] min-h-96 w-full rounded-xl border lg:h-[calc(100dvh-13rem)]"
      />
    </section>
  );
}

/** "missing": finance purchases with no EMI details yet, such as sales imported from Tally. */
type View = EmiView | "missing";

const VIEWS: Array<{ key: View; label: string }> = [
  { key: "week", label: "Due this week" },
  { key: "overdue", label: "Overdue" },
  { key: "active", label: "All active" },
  { key: "closed", label: "Closed" },
  { key: "missing", label: "Needs details" },
  { key: "consent", label: "Needs consent" },
];
const COLS = "md:grid-cols-[1.8fr_1.4fr_1fr_1fr_1fr]";
const MISSING_COLS = "md:grid-cols-[1.8fr_1.8fr_1fr_1fr]";
const str = (v: string | string[] | undefined) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

export default async function EmisPage({ searchParams }: PageProps<"/emis">) {
  await requirePermission("view");
  const sp = await searchParams;
  // Existing filtered and customer links still resolve to the original plans.
  if (!Object.keys(sp).length) return <LiveCare />;
  const view = VIEWS.find((v) => v.key === sp.view)?.key ?? "week";
  const missing = view === "missing";
  const params = {
    view,
    q: str(sp.q),
    lender: str(sp.lender),
    dueFrom: !missing && str(sp.dueFrom) && isPlainDate(str(sp.dueFrom)) ? str(sp.dueFrom) : undefined,
    dueTo: !missing && str(sp.dueTo) && isPlainDate(str(sp.dueTo)) ? str(sp.dueTo) : undefined,
  };
  const lenderId = params.lender && /^\d+$/.test(params.lender) ? Number(params.lender) : undefined;
  const page = Number(sp.page) || 1;
  const db = getDb();
  const today = todayIST();
  const [lenders, list, needsDetails] = await Promise.all([
    listEntries(db, "lender", { includeInactive: true }),
    missing ? null : listEmiPlans(db, { view: view as EmiView, q: params.q, lenderId, dueFrom: params.dueFrom, dueTo: params.dueTo, page }),
    missing ? listFinanceWithoutPlan(db, { q: params.q, lenderId, page }) : null,
  ]);
  const filterCount = [params.lender, params.dueFrom, params.dueTo].filter(Boolean).length;
  const filtered = Boolean(params.q) || filterCount > 0;

  return (
    <div>
      <PageHeader
        title="EMIs"
        description={
          view === "week"
            ? `Instalments due ${formatPlainDate(today)} to ${formatPlainDate(addDays(today, 6))}`
            : missing
              ? "Finance purchases with no EMI details yet, so no reminders can be sent. Open one to add its EMI details."
              : view === "consent"
                ? "Customers who haven't agreed to EMI reminders on WhatsApp, so none are sent. Ask them, then tick the box on their page."
                : "Paid amounts are only as current as the last update by staff or import."
        }
      />
      <LinkTabs current={view} tabs={VIEWS.map((v) => ({ key: v.key, label: v.label, href: withParams("/emis", { ...params, view: undefined }, { view: v.key }) }))} />

      <Form action="/emis" key={JSON.stringify(params)} className="panel mb-5" role="search" aria-label="Filter EMIs">
        <input type="hidden" name="view" value={view} />
        <div className="flex flex-wrap items-center gap-2 p-3 sm:p-4">
          <div className="relative min-w-44 flex-1 sm:max-w-md">
            <Label htmlFor="e-q" className="sr-only">{missing ? "Name, mobile or bill" : "Name, mobile or agreement"}</Label>
            <Search className="pointer-events-none absolute top-3.5 left-3 size-4 text-muted-foreground" aria-hidden />
            <Input id="e-q" name="q" type="search" defaultValue={params.q} placeholder={missing ? "Name, mobile or bill" : "Name, mobile or agreement"} className="pl-9" />
          </div>
          <Button type="submit" variant="outline">Search</Button>
          {filtered && (
            <Link href={`/emis?view=${view}`} className={buttonVariants({ variant: "ghost" })}>
              Clear all
            </Link>
          )}
        </div>
        <FilterDisclosure count={filterCount}>
          <div className="grid gap-3 border-t p-3 sm:grid-cols-2 sm:p-4 xl:grid-cols-4">
            <div className="space-y-1.5">
              <Label htmlFor="e-lender">Lender</Label>
              <NativeSelect id="e-lender" name="lender" defaultValue={params.lender ?? ""}>
                <option value="">Any lender</option>
                {lenders.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </NativeSelect>
            </div>
            {!missing && (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="e-from">Due from</Label>
                  <Input id="e-from" type="date" name="dueFrom" defaultValue={params.dueFrom} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="e-to">Due to</Label>
                  <Input id="e-to" type="date" name="dueTo" defaultValue={params.dueTo} />
                </div>
              </>
            )}
            <div className="flex items-end"><Button type="submit">Apply filters</Button></div>
          </div>
        </FilterDisclosure>
      </Form>

      {needsDetails && (
        <>
          <p className="mb-2 text-sm text-muted-foreground">
            {needsDetails.total.toLocaleString("en-IN")} finance purchase{needsDetails.total === 1 ? "" : "s"} without EMI details
          </p>
          {needsDetails.rows.length === 0 ? (
            <EmptyState title={filtered ? "No purchases match" : "Every finance purchase has its EMI details"}>
              {filtered ? "Try removing a filter." : "Finance sales imported from Tally without EMI details show up here until someone adds them."}
            </EmptyState>
          ) : (
            <ListTable head={["Customer", "Phone and lender", "Bought", "Amount"]} columns={MISSING_COLS}>
              {needsDetails.rows.map((r) => (
                <ListRow key={r.purchaseId} href={`/purchases/${r.purchaseId}/edit`} columns={MISSING_COLS}>
                  <div className="min-w-0">
                    <p className="truncate font-medium">{customerLabel(r.customerName)}</p>
                    <p className="text-sm text-muted-foreground">{formatMobile(r.mobile)}</p>
                  </div>
                  <div className="min-w-0 text-sm">
                    <span className="block truncate">{[r.brandName, r.model].filter(Boolean).join(" ") || "Phone"}</span>
                    <span className="block text-xs text-muted-foreground">{r.lenderName}</span>
                  </div>
                  <div className="text-sm">
                    {formatPlainDate(r.purchaseDate)}
                    <span className="block text-xs text-muted-foreground">Bill {r.billNo}</span>
                  </div>
                  <div className="text-sm">
                    {formatPaise(r.amountPaise)}
                    <span className="block text-xs font-medium text-primary">Add EMI details</span>
                  </div>
                </ListRow>
              ))}
            </ListTable>
          )}
          <Pagination page={needsDetails.page} pageSize={needsDetails.pageSize} total={needsDetails.total} href={(p) => withParams("/emis", params, { page: p })} />
        </>
      )}

      {list && (
        <>
          <p className="mb-2 text-sm text-muted-foreground">
            {list.total.toLocaleString("en-IN")} plan{list.total === 1 ? "" : "s"}
          </p>
          {list.rows.length === 0 ? (
            <EmptyState
              title={
                view === "week"
                  ? "No EMIs due in the next 7 days"
                  : view === "overdue"
                    ? "Nothing overdue"
                    : view === "consent"
                      ? "Every customer with an active plan has agreed to reminders"
                      : "No plans here"
              }
            >
              {filtered
                ? "Try removing a filter."
                : view === "consent"
                  ? "Customers who haven't agreed to EMI reminders show up here."
                  : "Plans appear here when a finance purchase is added or imported."}
            </EmptyState>
          ) : (
            <ListTable head={["Customer", "Phone and lender", "Next due", "EMI", "Balance"]} columns={COLS}>
              {list.rows.map((r) => (
                <ListRow key={r.planId} href={`/emis/${r.planId}`} columns={COLS}>
                  <div className="min-w-0">
                    <p className="truncate font-medium">
                      {customerLabel(r.customerName)} {r.optedOutAt && <Badge tone="warning">Opted out</Badge>}
                      {!r.optedOutAt && !r.remindersOptIn && r.status === "active" && <Badge tone="warning">No consent</Badge>}
                    </p>
                    <p className="text-sm text-muted-foreground">{formatMobile(r.mobile)}</p>
                  </div>
                  <div className="text-sm">
                    {[r.brandName, r.model].filter(Boolean).join(" ") || "Phone"}
                    <span className="block text-xs text-muted-foreground">{r.lenderName}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-sm md:block">
                    <span className="font-medium">{r.status === "active" && r.nextDueDate ? formatPlainDate(r.nextDueDate) : "—"}</span>
                    <span className="md:block">
                      <DueBadge nextDueDate={r.nextDueDate} today={today} status={r.status} />
                    </span>
                  </div>
                  <div className="text-sm">
                    <span className="md:hidden">EMI </span>{formatPaise(r.emiAmountPaise)} × {r.tenureMonths}
                    <span className="block text-xs text-muted-foreground">
                      {r.lastReminderAt ? `Reminded ${formatRelativeDay(r.lastReminderAt)}` : "Not reminded yet"}
                    </span>
                  </div>
                  <div className="text-sm">
                    <span className="md:hidden">Balance </span>{formatPaise(balancePaise(r))}
                    <span className="block text-xs text-muted-foreground">paid updated {formatRelativeDay(r.paidUpdatedAt)}</span>
                  </div>
                </ListRow>
              ))}
            </ListTable>
          )}
          <Pagination page={list.page} pageSize={list.pageSize} total={list.total} href={(p) => withParams("/emis", params, { page: p })} />
        </>
      )}
    </div>
  );
}
