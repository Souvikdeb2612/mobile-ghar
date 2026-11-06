import { Gift, MessageCircle, Plus, Ticket } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { SearchBox } from "@/components/search-box";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { addDays, formatPlainDate } from "@/lib/dates";
import { formatPaise } from "@/lib/money";
import { can } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { getDb } from "@/server/db";
import { dashboardFigures } from "@/server/services/dashboard";
import { requirePermission } from "@/server/session";

export const metadata = { title: "Dashboard" };

function Figure({ href, value, label, sub }: { href: string; value: ReactNode; label: string; sub?: ReactNode }) {
  return (
    <Link href={href} className="block rounded-lg bg-muted/70 px-4 py-3 transition-colors hover:bg-accent">
      <span className="block text-2xl font-semibold tabular-nums text-primary md:text-3xl">{value}</span>
      <span className="text-sm text-muted-foreground">{label}</span>
      {sub && <span className="mt-0.5 block text-xs text-muted-foreground">{sub}</span>}
    </Link>
  );
}

function FigureRow({ href, value, label }: { href: string; value: number; label: string }) {
  return (
    <Link href={href} className="flex items-baseline justify-between gap-3 rounded-lg bg-muted/70 px-4 py-2.5 transition-colors hover:bg-accent">
      <span className="text-sm text-muted-foreground">{label}</span>
      <span className="text-2xl font-semibold tabular-nums text-primary">{value.toLocaleString("en-IN")}</span>
    </Link>
  );
}

export default async function DashboardPage() {
  const user = await requirePermission("view");
  const f = await dashboardFigures(getDb());
  const isAdmin = can(user.role, "sendOffers");
  const offerSpend = f.messages.offers.spendPaise;
  const capUsed = f.offerCapPaise > 0 ? Math.min(100, Math.round((offerSpend / f.offerCapPaise) * 100)) : 100;

  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <h1 className="text-2xl font-semibold tracking-tight">Find a customer</h1>
        <SearchBox size="large" />
        <p className="text-xs text-muted-foreground">Type a mobile number, an IMEI, a bill or card number, or part of a name.</p>
      </section>

      <div className="flex flex-wrap gap-2">
        <Link href="/customers/new" className={buttonVariants()}>
          <Plus aria-hidden /> New customer or sale
        </Link>
        <Link href="/rewards/redeem" className={buttonVariants({ variant: "outline" })}>
          <Ticket aria-hidden /> Redeem voucher
        </Link>
        {isAdmin && (
          <Link href="/messages/offers/new" className={buttonVariants({ variant: "outline" })}>
            <MessageCircle aria-hidden /> New offer
          </Link>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="p-4 md:p-5">
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">EMIs</h2>
          <Figure
            href="/emis?view=week"
            value={f.emisDueThisWeek.toLocaleString("en-IN")}
            label="Due in the next 7 days"
            sub={`${formatPlainDate(f.today)} to ${formatPlainDate(addDays(f.today, 6))}`}
          />
        </Card>

        <Card className="p-4 md:p-5">
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted-foreground">Messages this month</h2>
          <div className="grid grid-cols-2 gap-2">
            <Figure href="/messages?category=utility&month=this" value={f.messages.reminders.sent.toLocaleString("en-IN")} label="Reminders sent" />
            <Figure href="/messages?category=marketing&month=this" value={f.messages.offers.sent.toLocaleString("en-IN")} label="Offers sent" />
          </div>
          <Link href="/messages?month=this" className="mt-3 block rounded-lg px-1 text-sm hover:underline">
            Estimated spend so far: <strong className="tabular-nums">{formatPaise(f.messages.totalSpendPaise)}</strong>
          </Link>
          <div className="mt-2 px-1">
            <div className="flex justify-between text-xs text-muted-foreground">
              <span>Offers: {formatPaise(offerSpend)}</span>
              <span>Monthly cap {formatPaise(f.offerCapPaise)}</span>
            </div>
            <div className="mt-1 h-2 overflow-hidden rounded-full bg-muted" role="meter" aria-valuenow={capUsed} aria-valuemin={0} aria-valuemax={100} aria-label="Offer spend against the monthly cap">
              <div className={cn("h-full rounded-full", capUsed >= 90 ? "bg-destructive" : "bg-primary")} style={{ width: `${capUsed}%` }} />
            </div>
          </div>
        </Card>

        <Card className="p-4 md:p-5">
          <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            <Gift className="size-4" aria-hidden /> Vouchers
          </h2>
          <div className="space-y-2">
            <FigureRow href="/rewards?view=active" value={f.vouchers.active} label="Active" />
            <FigureRow href="/rewards?view=expiring" value={f.vouchers.expiring} label="Expiring in 30 days" />
            <FigureRow href="/rewards?view=redeemed&month=this" value={f.vouchers.redeemedThisMonth} label="Used this month" />
          </div>
        </Card>
      </div>
    </div>
  );
}
