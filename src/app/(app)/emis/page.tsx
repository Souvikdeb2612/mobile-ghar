import Link from "next/link";
import { EmptyState, LinkTabs, ListRow, ListTable, PageHeader, Pagination, withParams } from "@/components/page";
import { DueBadge } from "@/components/status";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input, Label, NativeSelect } from "@/components/ui/input";
import { addDays, formatPlainDate, formatRelativeDay, isPlainDate, todayIST } from "@/lib/dates";
import { balancePaise } from "@/lib/emi";
import { formatPaise } from "@/lib/money";
import { formatMobile } from "@/lib/phone";
import { getDb } from "@/server/db";
import { listEmiPlans, type EmiView } from "@/server/services/emis";
import { listEntries } from "@/server/services/reference";
import { requirePermission } from "@/server/session";

export const metadata = { title: "EMIs" };

const VIEWS: Array<{ key: EmiView; label: string }> = [
  { key: "week", label: "Due this week" },
  { key: "overdue", label: "Overdue" },
  { key: "active", label: "All active" },
  { key: "closed", label: "Closed" },
];
const COLS = "md:grid-cols-[1.8fr_1.4fr_1fr_1fr_1fr]";
const str = (v: string | string[] | undefined) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

export default async function EmisPage({ searchParams }: PageProps<"/emis">) {
  await requirePermission("view");
  const sp = await searchParams;
  const view = (VIEWS.find((v) => v.key === sp.view)?.key ?? "week") as EmiView;
  const params = {
    view,
    q: str(sp.q),
    lender: str(sp.lender),
    dueFrom: str(sp.dueFrom) && isPlainDate(str(sp.dueFrom)) ? str(sp.dueFrom) : undefined,
    dueTo: str(sp.dueTo) && isPlainDate(str(sp.dueTo)) ? str(sp.dueTo) : undefined,
  };
  const db = getDb();
  const today = todayIST();
  const [lenders, list] = await Promise.all([
    listEntries(db, "lender", { includeInactive: true }),
    listEmiPlans(db, {
      view,
      q: params.q,
      lenderId: params.lender && /^\d+$/.test(params.lender) ? Number(params.lender) : undefined,
      dueFrom: params.dueFrom,
      dueTo: params.dueTo,
      page: Number(sp.page) || 1,
    }),
  ]);
  const filtered = params.q || params.lender || params.dueFrom || params.dueTo;

  return (
    <div>
      <PageHeader
        title="EMIs"
        description={
          view === "week"
            ? `Instalments due ${formatPlainDate(today)} to ${formatPlainDate(addDays(today, 6))}`
            : "Paid amounts are only as current as the last update by staff or import."
        }
      />
      <LinkTabs current={view} tabs={VIEWS.map((v) => ({ key: v.key, label: v.label, href: withParams("/emis", { ...params, view: undefined }, { view: v.key }) }))} />

      <form className="mb-4 grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-2 lg:grid-cols-[2fr_1.2fr_1fr_1fr_auto]" aria-label="Filter EMIs">
        <input type="hidden" name="view" value={view} />
        <div className="space-y-1.5">
          <Label htmlFor="e-q">Name, mobile or agreement</Label>
          <Input id="e-q" name="q" defaultValue={params.q} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="e-lender">Lender</Label>
          <NativeSelect id="e-lender" name="lender" defaultValue={params.lender ?? ""}>
            <option value="">Any lender</option>
            {lenders.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="e-from">Due from</Label>
          <Input id="e-from" type="date" name="dueFrom" defaultValue={params.dueFrom} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="e-to">Due to</Label>
          <Input id="e-to" type="date" name="dueTo" defaultValue={params.dueTo} />
        </div>
        <div className="flex items-end gap-2">
          <Button type="submit">Filter</Button>
          {filtered && (
            <Link href={`/emis?view=${view}`} className={buttonVariants({ variant: "ghost" })}>
              Clear
            </Link>
          )}
        </div>
      </form>

      <p className="mb-2 text-sm text-muted-foreground">
        {list.total.toLocaleString("en-IN")} plan{list.total === 1 ? "" : "s"}
      </p>
      {list.rows.length === 0 ? (
        <EmptyState title={view === "week" ? "No EMIs due in the next 7 days" : view === "overdue" ? "Nothing overdue" : "No plans here"}>
          {filtered ? "Try removing a filter." : "Plans appear here when a finance purchase is added or imported."}
        </EmptyState>
      ) : (
        <ListTable head={["Customer", "Phone and lender", "Next due", "EMI", "Balance"]} columns={COLS}>
          {list.rows.map((r) => (
            <ListRow key={r.planId} href={`/emis/${r.planId}`} columns={COLS}>
              <div className="min-w-0">
                <p className="truncate font-medium">
                  {r.customerName} {r.optedOutAt && <Badge tone="warning">Opted out</Badge>}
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
                {formatPaise(r.emiAmountPaise)} × {r.tenureMonths}
                <span className="block text-xs text-muted-foreground">
                  {r.lastReminderAt ? `Reminded ${formatRelativeDay(r.lastReminderAt)}` : "Not reminded yet"}
                </span>
              </div>
              <div className="text-sm">
                {formatPaise(balancePaise(r))}
                <span className="block text-xs text-muted-foreground">paid updated {formatRelativeDay(r.paidUpdatedAt)}</span>
              </div>
            </ListRow>
          ))}
        </ListTable>
      )}
      <Pagination page={list.page} pageSize={list.pageSize} total={list.total} href={(p) => withParams("/emis", params, { page: p })} />
    </div>
  );
}
