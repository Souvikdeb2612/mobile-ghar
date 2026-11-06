import Link from "next/link";
import { EmptyState, ListRow, ListTable, PageHeader } from "@/components/page";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { formatDateTime } from "@/lib/dates";
import { formatPaise } from "@/lib/money";
import { getDb } from "@/server/db";
import { requirePermission } from "@/server/session";
import { listCampaigns } from "@/server/whatsapp/offers";

export const metadata = { title: "Offers" };

const STATUS = {
  draft: ["Draft", "neutral"],
  queued: ["Queued", "neutral"],
  sending: ["Sending", "teal"],
  done: ["Finished", "success"],
  cancelled: ["Cancelled", "danger"],
} as const;
const COLS = "md:grid-cols-[2fr_1fr_1fr_1.2fr]";

export default async function OffersPage() {
  await requirePermission("sendOffers");
  const rows = await listCampaigns(getDb());
  return (
    <div>
      <PageHeader
        title="Offers"
        back={{ href: "/messages", label: "Messages" }}
        description="WhatsApp offers to selected customers who agreed to receive them."
        actions={
          <Link href="/messages/offers/new" className={buttonVariants()}>
            New offer
          </Link>
        }
      />
      {rows.length === 0 ? (
        <EmptyState title="No offers sent yet" action={<Link href="/messages/offers/new" className={buttonVariants()}>Create an offer</Link>}>
          Choose customers by brand, model, lender or purchase date. You see the cost before anything is sent.
        </EmptyState>
      ) : (
        <ListTable head={["Offer", "Recipients", "Estimated cost", "Status"]} columns={COLS}>
          {rows.map(({ campaign: c, createdByName, sent, queued }) => {
            const [label, tone] = STATUS[c.status];
            return (
              <ListRow key={c.id} href={`/messages/offers/${c.id}`} columns={COLS}>
                <div className="min-w-0">
                  <p className="truncate font-medium">{c.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {c.templateName} · {createdByName} · {formatDateTime(c.createdAt)}
                  </p>
                </div>
                <div className="text-sm">
                  {c.recipientCount.toLocaleString("en-IN")}
                  <span className="block text-xs text-muted-foreground">
                    {sent} sent{queued ? ` · ${queued} waiting` : ""}
                  </span>
                </div>
                <div className="text-sm">{formatPaise(c.estCostPaise)}</div>
                <div>
                  <Badge tone={tone}>{label}</Badge>
                </div>
              </ListRow>
            );
          })}
        </ListTable>
      )}
    </div>
  );
}
