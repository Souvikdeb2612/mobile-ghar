import {StoreSummary} from "./store-summary";
import {LatestStoreCheck,MonthCheck} from "./reports/month-check";
import { dailyPhoneMargin } from "@/server/services/reports";
import { ProfitAmount } from "@/components/report-table";
import { BellRing, ChartNoAxesCombined, CalendarClock, CalendarDays, ChevronRight, Gift, MessageCircle, Plus, Ticket, Wallet, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { DeviceArt } from "@/components/brand";
import { PageHeader } from "@/components/page";
import { SearchBox } from "@/components/search-box";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { customerLabel } from "@/lib/customer-name";
import { addDays, formatPlainDate } from "@/lib/dates";
import { formatPaise } from "@/lib/money";
import { can } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { getDb } from "@/server/db";
import { dashboardFigures } from "@/server/services/dashboard";
import { requirePermission } from "@/server/session";

export const metadata = { title: "Dashboard" };

function Metric({ href, value, label, period, icon: Icon }: { href: string; value: number; label: string; period: string; icon: LucideIcon }) {
  return (
    <Link href={href} className="group relative min-w-0 px-4 py-4 transition-colors hover:bg-muted/75 focus-visible:z-10 focus-visible:outline-offset-[-3px] sm:px-5">
      <span className="mb-3 flex items-center justify-between gap-2">
        <span className="grid size-8 place-items-center rounded-lg bg-accent text-primary"><Icon className="size-4" aria-hidden /></span>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-colors group-hover:text-primary" aria-hidden />
      </span>
      <strong className="block text-3xl leading-none font-semibold tracking-tight tabular-nums">{value.toLocaleString("en-IN")}</strong>
      <span className="mt-1.5 block text-sm font-semibold">{label}</span>
      <span className="mt-0.5 block text-xs text-muted-foreground">{period}</span>
    </Link>
  );
}

function VoucherFigure({ href, value, label }: { href: string; value: number; label: string }) {
  return (
    <li>
      <Link href={href} className="flex min-h-10 items-center justify-between gap-3 rounded-md text-sm transition-colors hover:text-primary">
        <span>{label}</span>
        <span className="flex items-center gap-2 font-semibold tabular-nums">
          {value.toLocaleString("en-IN")} <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden />
        </span>
      </Link>
    </li>
  );
}

const dashboardDate = new Intl.DateTimeFormat("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

export default async function DashboardPage() {
  const user = await requirePermission("view");
  const f = await dashboardFigures(getDb());
  const margin = can(user.role, "viewReports") ? await dailyPhoneMargin(getDb(), f.today) : null;
  const offerSpend = f.messages.offers.spendPaise;
  const capUsed = f.offerCapPaise > 0 ? Math.min(100, Math.round((offerSpend / f.offerCapPaise) * 100)) : 100;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dashboard"
        description={
          <span className="inline-flex items-center gap-2">
            <CalendarDays className="size-4" aria-hidden />
            <time dateTime={f.today}>{dashboardDate.format(new Date(f.today))}</time>
          </span>
        }
        actions={
          <Link href="/customers/new" className={cn(buttonVariants(), "hidden sm:inline-flex")}>
            <Plus aria-hidden /> New customer or sale
          </Link>
        }
      />

      {margin && <LatestStoreCheck/>}
      {margin && <StoreSummary from={f.today.slice(0,7)+"-01"} to={f.today}/>}
      {margin && <MonthCheck to={f.today} compact/>}
      {margin && (
        <Link href={"/reports?from=" + f.today + "&to=" + f.today} className="panel block space-y-2 p-5 hover:bg-muted/50">
          <h2 className="font-semibold">Today · Phone sales profit / loss</h2>
          <div className="text-2xl font-semibold tabular-nums">
            {margin.costedPieces ? <ProfitAmount paise={margin.profitPaise} /> : margin.pieces ? "Cost unavailable" : "No phone sales recorded"}
          </div>
          <p className="text-sm">{margin.costedPieces} of {margin.pieces} phones matched by IMEI
            {margin.costedPieces > 0 && <> · Sales {formatPaise(margin.costedSalesPaise)} · Cost {formatPaise(margin.costPaise)}</>}
          </p>
          {margin.pieces > margin.costedPieces && <p className="text-sm font-medium">Excluded {margin.pieces - margin.costedPieces} without purchase cost</p>}
          <p className="text-xs text-muted-foreground">GST-inclusive margin before shop expenses · View sales report</p>
        </Link>
      )}
      <section className="panel overflow-hidden" aria-labelledby="customer-lookup-heading">
        <div className="counter-panel relative isolate overflow-hidden px-4 py-6 text-white sm:px-7 sm:py-7">
          <DeviceArt className="hidden sm:block" />
          <div className="relative z-10 max-w-[34rem] sm:w-3/5">
            <h2 id="customer-lookup-heading" className="mb-1 text-[1.65rem] leading-tight font-semibold tracking-tight sm:text-[2rem]">Find a customer</h2>
            <p className="mb-4 text-sm text-[#d0ece5]">Look up a mobile number, IMEI, bill, voucher card or name.</p>
            <SearchBox size="large" className="border-white/50" />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 px-3 py-2.5 sm:px-5">
          <Link href="/customers/new" className={buttonVariants({ className: "w-full sm:hidden" })}>
            <Plus aria-hidden /> New customer or sale
          </Link>
          <Link href="/rewards/redeem" className={buttonVariants({ variant: "ghost" })}>
            <Ticket className="text-primary" aria-hidden /> Redeem voucher
          </Link>
          {can(user.role, "viewReports") && (
            <Link href="/reports" className={buttonVariants({ variant: "ghost" })}>
              <ChartNoAxesCombined className="text-primary" aria-hidden /> Business reports
            </Link>
          )}
          {can(user.role, "sendOffers") && (
            <Link href="/messages/offers/new" className={buttonVariants({ variant: "ghost" })}>
              <MessageCircle className="text-primary" aria-hidden /> New offer
            </Link>
          )}
        </div>
      </section>

      <section aria-labelledby="overview-heading">
        <h2 id="overview-heading" className="mb-3 text-lg font-semibold tracking-tight">At a glance</h2>
        <div className="panel grid grid-cols-2 overflow-hidden [&>a:nth-child(2n+1)]:border-r [&>a:nth-child(-n+2)]:border-b md:grid-cols-4 md:[&>a:not(:last-child)]:border-r md:[&>a:nth-child(-n+2)]:border-b-0">
          <Metric href="/emis?view=week" label="EMIs due" period="Next 7 days" value={f.emisDueThisWeek} icon={CalendarClock} />
          <Metric href="/messages?category=utility&month=this" label="Reminders sent" period="This month" value={f.messages.reminders.sent} icon={BellRing} />
          <Metric href="/messages?category=marketing&month=this" label="Offers sent" period="This month" value={f.messages.offers.sent} icon={MessageCircle} />
          <Metric href="/rewards?view=active" label="Active vouchers" period="Available to redeem" value={f.vouchers.active} icon={Gift} />
        </div>
      </section>

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        <Card aria-labelledby="upcoming-emis-heading">
          <CardHeader className="items-center border-b pb-4">
            <div>
              <CardTitle id="upcoming-emis-heading">Upcoming EMIs</CardTitle>
              <CardDescription>{formatPlainDate(f.today)} – {formatPlainDate(addDays(f.today, 6))}</CardDescription>
            </div>
            <Link href="/emis?view=week" className={buttonVariants({ variant: "outline", size: "sm" })}>View EMI list</Link>
          </CardHeader>
          {f.upcomingEmis.length > 0 ? (
            <ul className="divide-y">
              {f.upcomingEmis.map((emi) => (
                <li key={emi.id}>
                  <Link href={`/emis/${emi.id}`} className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/70 focus-visible:outline-offset-[-3px] md:px-5">
                    <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-primary"><CalendarClock className="size-4" aria-hidden /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">{customerLabel(emi.customer)}</span>
                      <span className="block truncate text-xs text-muted-foreground">{emi.lender}</span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block text-sm font-semibold tabular-nums">{formatPaise(emi.amountPaise)}</span>
                      <time dateTime={emi.dueDate ?? undefined} className={cn("block text-xs", emi.dueDate === f.today ? "font-semibold text-warning" : "text-muted-foreground")}>
                        {emi.dueDate === f.today ? "Due today" : formatPlainDate(emi.dueDate)}
                      </time>
                    </span>
                    <ChevronRight className="hidden size-4 shrink-0 text-muted-foreground sm:block" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <CardContent className="flex items-center gap-3 py-6 text-sm text-muted-foreground">
              <CalendarClock className="size-5 text-primary" aria-hidden /> No instalments due in the next 7 days.
            </CardContent>
          )}
          <div className="flex flex-wrap items-center gap-2 border-t px-3 py-2 md:px-4">
            <Link href="/emis?view=overdue" className={buttonVariants({ variant: "ghost", size: "sm" })}>Overdue EMIs</Link>
            <Link href="/emis?view=missing" className={buttonVariants({ variant: "ghost", size: "sm" })}>Needs EMI details</Link>
          </div>
        </Card>

        <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-1">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><Wallet className="size-4 text-primary" aria-hidden /> WhatsApp spend</CardTitle>
              <Link href="/messages?month=this" className="rounded text-sm font-medium text-primary underline-offset-4 hover:underline">Message log</Link>
            </CardHeader>
            <CardContent>
              <p className="text-2xl font-semibold tracking-tight">{formatPaise(f.messages.totalSpendPaise)}</p>
              <p className="mb-4 text-xs text-muted-foreground">Estimated total this month</p>
              <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-xs">
                <span className="font-medium">Offers · {formatPaise(offerSpend)}</span>
                <span className="text-muted-foreground">{formatPaise(f.offerCapPaise)} monthly cap</span>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted" role="meter" aria-valuenow={capUsed} aria-valuemin={0} aria-valuemax={100} aria-label="Monthly offer cap used">
                <div className={cn("h-full rounded-full", capUsed >= 90 ? "bg-destructive" : "bg-primary")} style={{ width: `${capUsed}%` }} />
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><Gift className="size-4 text-primary" aria-hidden /> Voucher activity</CardTitle>
            </CardHeader>
            <CardContent className="pt-1">
              <ul className="divide-y">
                <VoucherFigure href="/rewards?view=expiring" label="Expiring in 30 days" value={f.vouchers.expiring} />
                <VoucherFigure href="/rewards?view=redeemed&month=this" label="Used this month" value={f.vouchers.redeemedThisMonth} />
              </ul>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
