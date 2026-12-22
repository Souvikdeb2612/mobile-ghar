import { Search, Ticket, TicketPlus } from "lucide-react";
import Form from "next/form";
import Link from "next/link";
import { EmptyState, LinkTabs, ListRow, ListTable, PageHeader, Pagination, withParams } from "@/components/page";
import { VoucherStatus } from "@/components/status";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDateTime, formatPlainDate, startOfMonthIST } from "@/lib/dates";
import { formatPaise } from "@/lib/money";
import { formatMobile } from "@/lib/phone";
import { getDb } from "@/server/db";
import { listVouchers, type VoucherView } from "@/server/services/vouchers";
import { requirePermission } from "@/server/session";

export const metadata = { title: "Rewards" };

const VIEWS: Array<{ key: VoucherView; label: string }> = [
  { key: "active", label: "Active" },
  { key: "expiring", label: "Expiring soon" },
  { key: "redeemed", label: "Used" },
  { key: "expired", label: "Expired" },
  { key: "cancelled", label: "Cancelled" },
  { key: "all", label: "All" },
];
const COLS = "md:grid-cols-[1fr_1.6fr_0.8fr_1.2fr]";

export default async function RewardsPage({ searchParams }: PageProps<"/rewards">) {
  await requirePermission("view");
  const sp = await searchParams;
  const view = (VIEWS.find((v) => v.key === sp.view)?.key ?? "active") as VoucherView;
  const q = typeof sp.q === "string" && sp.q.trim() ? sp.q.trim() : undefined;
  const thisMonth = sp.month === "this" && view === "redeemed";
  const params = { view, q, month: thisMonth ? "this" : undefined };
  const list = await listVouchers(getDb(), { view, q, redeemedThisMonth: thisMonth, page: Number(sp.page) || 1 }, startOfMonthIST());

  return (
    <div>
      <PageHeader
        title="Rewards"
        description="VIP vouchers issued from purchases, valid for a single use."
        actions={
          <>
            <Link href="/rewards/issue" className={buttonVariants({ variant: "outline" })}>
              <TicketPlus aria-hidden /> Issue voucher
            </Link>
            <Link href="/rewards/redeem" className={buttonVariants()}>
              <Ticket aria-hidden /> Redeem voucher
            </Link>
          </>
        }
      />
      <LinkTabs current={view} tabs={VIEWS.map((v) => ({ key: v.key, label: v.label, href: withParams("/rewards", { q }, { view: v.key }) }))} />
      <Form action="/rewards" key={JSON.stringify(params)} className="panel mb-4 flex flex-wrap items-center gap-2 p-3 sm:p-4" role="search" aria-label="Find a voucher">
        <input type="hidden" name="view" value={view} />
        {thisMonth && <input type="hidden" name="month" value="this" />}
        <div className="relative min-w-44 flex-1 sm:max-w-md">
          <label htmlFor="v-q" className="sr-only">Card number, bill number or name</label>
          <Search className="pointer-events-none absolute top-3.5 left-3 size-4 text-muted-foreground" aria-hidden />
          <Input id="v-q" name="q" type="search" defaultValue={q} placeholder="Card, bill or name" className="pl-9" />
        </div>
        <Button type="submit" variant="outline">
          Find
        </Button>
        {q && <Link href={withParams("/rewards", params, { q: undefined })} className={buttonVariants({ variant: "ghost" })}>Clear search</Link>}
      </Form>
      <p className="mb-2 text-sm text-muted-foreground">
        {list.total.toLocaleString("en-IN")} voucher{list.total === 1 ? "" : "s"}
        {view === "expiring" && " ending in the next 30 days"}
        {thisMonth && " used this month"}
      </p>
      {list.rows.length === 0 ? (
        <EmptyState title={q ? "No vouchers match your search" : "No vouchers here"}>
          {q ? "Check the card number, bill number or name." : view === "active" ? "Use Issue voucher to find a purchase by bill number or IMEI, or start from the purchase on the customer's page." : "Choose another voucher status to see more."}
        </EmptyState>
      ) : (
        <ListTable head={["Card", "Customer", "Amount", view === "redeemed" ? "Used" : "Valid until"]} columns={COLS}>
          {list.rows.map((v) => (
            <ListRow key={v.id} href={`/rewards/${v.id}`} columns={COLS}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono font-medium">{v.cardNo}</span>
                <VoucherStatus status={v.status} />
              </div>
              <div className="min-w-0 text-sm">
                <span className="block truncate">{v.customerName}</span>
                <span className="text-xs text-muted-foreground">{formatMobile(v.customerMobile)}</span>
              </div>
              <div className="text-sm font-medium">{formatPaise(v.amountPaise)}</div>
              <div className="text-sm">
                <span className="text-muted-foreground md:hidden">{view === "redeemed" ? "Used " : "Valid until "}</span>
                {view === "redeemed" && v.redeemedAt ? formatDateTime(v.redeemedAt) : formatPlainDate(v.expiresOn)}
              </div>
            </ListRow>
          ))}
        </ListTable>
      )}
      <Pagination page={list.page} pageSize={list.pageSize} total={list.total} href={(p) => withParams("/rewards", params, { page: p })} />
    </div>
  );
}
