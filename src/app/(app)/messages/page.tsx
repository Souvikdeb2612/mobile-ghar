import { BellRing, Clock3, MessageCircle } from "lucide-react";
import Form from "next/form";
import Link from "next/link";
import { EmptyState, LinkTabs, ListRow, ListTable, PageHeader, Pagination, withParams } from "@/components/page";
import { MessageStatus } from "@/components/status";
import { buttonVariants } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/input";
import { customerLabel } from "@/lib/customer-name";
import { formatDateTime } from "@/lib/dates";
import { formatPaise } from "@/lib/money";
import { can } from "@/lib/permissions";
import { maskMobile } from "@/lib/phone";
import { LANGUAGES } from "@/lib/schemas";
import { getDb } from "@/server/db";
import { listMessages, monthMessageStats, queuedCount, type MessageFilters } from "@/server/services/messages";
import { requirePermission } from "@/server/session";
import { SEND_MODE_LABELS, whatsappConfig } from "@/server/whatsapp/config";

export const metadata = { title: "Messages" };

const COLS = "md:grid-cols-[1.4fr_1.4fr_1.4fr_1fr]";
const STATUSES = ["sent", "failed", "skipped", "queued"] as const;

export default async function MessagesPage({ searchParams }: PageProps<"/messages">) {
  const user = await requirePermission("view");
  const sp = await searchParams;
  const category = sp.category === "utility" || sp.category === "marketing" ? sp.category : undefined;
  const status = STATUSES.find((s) => s === sp.status);
  const thisMonth = sp.month === "this";
  const campaignId = typeof sp.campaign === "string" && /^\d+$/.test(sp.campaign) ? Number(sp.campaign) : undefined;
  const params = { category, status, month: thisMonth ? "this" : undefined, campaign: campaignId ? String(campaignId) : undefined };
  const filters: MessageFilters = { category, status, thisMonth, campaignId, page: Number(sp.page) || 1 };
  const db = getDb();
  const [list, stats, waiting] = await Promise.all([listMessages(db, filters), monthMessageStats(db), queuedCount(db)]);
  const mode = whatsappConfig().mode;

  return (
    <div>
      <PageHeader
        title="Messages"
        description={SEND_MODE_LABELS[mode]}
        actions={
          can(user.role, "sendOffers") && (
            <>
              <Link href="/messages/offers" className={buttonVariants({ variant: "outline" })}>
                Offers
              </Link>
              <Link href="/messages/offers/new" className={buttonVariants()}>
                <MessageCircle aria-hidden /> New offer
              </Link>
            </>
          )
        }
      />
      <div className="panel mb-5 grid divide-y sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <div className="space-y-1 p-4">
          <p className="flex items-center gap-2 text-sm font-semibold"><BellRing className="size-4 shrink-0 text-primary" aria-hidden /> Reminders this month</p>
          <p className="text-2xl font-semibold tracking-tight">{stats.reminders.sent.toLocaleString("en-IN")}</p>
          <p className="text-xs text-muted-foreground">{stats.reminders.failed} failed · {formatPaise(stats.reminders.spendPaise)} estimated</p>
        </div>
        <div className="space-y-1 p-4">
          <p className="flex items-center gap-2 text-sm font-semibold"><MessageCircle className="size-4 shrink-0 text-primary" aria-hidden /> Offers this month</p>
          <p className="text-2xl font-semibold tracking-tight">{stats.offers.sent.toLocaleString("en-IN")}</p>
          <p className="text-xs text-muted-foreground">{stats.offers.failed} failed · {formatPaise(stats.offers.spendPaise)} estimated</p>
        </div>
        <div className="space-y-1 p-4">
          <p className="flex items-center gap-2 text-sm font-semibold"><Clock3 className="size-4 shrink-0 text-primary" aria-hidden /> Waiting to send</p>
          <p className="text-2xl font-semibold tracking-tight">{waiting.toLocaleString("en-IN")}</p>
          <p className="text-xs text-muted-foreground">Sent in order, reminders first, within the daily limit.</p>
        </div>
      </div>

      <LinkTabs
        current={category ?? "all"}
        tabs={[
          { key: "all", label: "All", href: withParams("/messages", { ...params, category: undefined }, {}) },
          { key: "utility", label: "Reminders", href: withParams("/messages", params, { category: "utility" }) },
          { key: "marketing", label: "Offers", href: withParams("/messages", params, { category: "marketing" }) },
        ]}
      />
      <Form action="/messages" key={JSON.stringify(params)} className="panel mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 p-3 text-sm sm:p-4" aria-label="Filter messages">
        {category && <input type="hidden" name="category" value={category} />}
        {campaignId && <input type="hidden" name="campaign" value={campaignId} />}
        <label htmlFor="m-status" className="sr-only">
          Status
        </label>
        <NativeSelect id="m-status" name="status" defaultValue={status ?? ""} className="w-auto">
          <option value="">Any status</option>
          <option value="sent">Sent, delivered or read</option>
          <option value="failed">Failed</option>
          <option value="skipped">Not sent</option>
          <option value="queued">Waiting to send</option>
        </NativeSelect>
        <label className="flex min-h-10 items-center gap-2">
          <input type="checkbox" name="month" value="this" defaultChecked={thisMonth} className="size-4 accent-[var(--primary)]" /> This month
        </label>
        <button type="submit" className={buttonVariants({ variant: "outline" })}>
          Apply filters
        </button>
        {(status || thisMonth || campaignId) && (
          <Link href={withParams("/messages", { category }, {})} className={buttonVariants({ variant: "ghost" })}>Clear filters</Link>
        )}
      </Form>

      {campaignId && (
        <p className="mb-4 text-sm text-muted-foreground">
          Showing messages from one offer.{" "}
          <Link href={`/messages/offers/${campaignId}`} className="font-medium text-primary underline">
            Open the offer
          </Link>
        </p>
      )}
      {list.rows.length === 0 ? (
        <EmptyState title="No messages here">
          {status || thisMonth || campaignId
            ? "No messages match these filters. Clear the filters to see all messages."
            : category === "marketing"
              ? "Offers appear here once they are queued and sent."
              : "Reminders and offers appear here as they are queued and sent."}
        </EmptyState>
      ) : (
        <ListTable head={["Customer", "Message", "Status", "When"]} columns={COLS}>
          {list.rows.map((m) => (
            <ListRow key={m.id} columns={COLS}>
              <div className="min-w-0">
                <Link href={`/customers/${m.customerId}`} className="block truncate font-medium hover:underline">
                  {customerLabel(m.customerName)}
                </Link>
                <span className="text-xs text-muted-foreground">{maskMobile(m.toMobile)}</span>
              </div>
              <div className="text-sm">
                {m.category === "utility" ? "EMI reminder" : m.campaignName ? `Offer: ${m.campaignName}` : "Offer"}
                <span className="block text-xs text-muted-foreground">
                  {m.templateName} · {LANGUAGES[m.language]}
                </span>
              </div>
              <div className="text-sm">
                <MessageStatus status={m.status} reason={m.errorCode} />
                {m.status === "failed" && m.errorTitle && <span className="block text-xs text-muted-foreground">{m.errorTitle}</span>}
              </div>
              <div className="text-xs text-muted-foreground">{formatDateTime(m.sentAt ?? m.createdAt)}</div>
            </ListRow>
          ))}
        </ListTable>
      )}
      <Pagination page={list.page} pageSize={list.pageSize} total={list.total} href={(p) => withParams("/messages", params, { page: p })} />
    </div>
  );
}
