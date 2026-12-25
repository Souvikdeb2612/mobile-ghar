import Link from "next/link";
import { notFound } from "next/navigation";
import { ClearParam } from "@/components/clear-param";
import { ActionButton } from "@/components/form";
import { DefinitionList, PageHeader } from "@/components/page";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { formatDateTime, formatPlainDate } from "@/lib/dates";
import { formatPaise } from "@/lib/money";
import { LANGUAGES } from "@/lib/schemas";
import { getDb } from "@/server/db";
import { requirePermission } from "@/server/session";
import { getCampaignDetail } from "@/server/whatsapp/offers";
import { cancelCampaignAction } from "../../actions";
import { OFFER_STATUS } from "../status";

export const metadata = { title: "Offer" };

export default async function OfferPage({ params, searchParams }: PageProps<"/messages/offers/[id]">) {
  await requirePermission("sendOffers");
  const { id } = await params;
  const sp = await searchParams;
  const d = /^\d+$/.test(id) ? await getCampaignDetail(getDb(), Number(id)) : null;
  if (!d) notFound();
  const c = d.campaign;
  const f = c.filters;
  const count = (s: string) => d.byStatus[s] ?? 0;
  const describeFilters = [
    f.brandIds?.length ? `${f.brandIds.length} brand(s)` : null,
    f.model ? `model contains "${f.model}"` : null,
    f.lenderIds?.length ? `${f.lenderIds.length} lender(s)` : null,
    f.paymentType ? (f.paymentType === "cash" ? "cash buyers" : "finance buyers") : null,
    f.purchasedFrom || f.purchasedTo ? `bought ${f.purchasedFrom ? `from ${formatPlainDate(f.purchasedFrom)}` : ""} ${f.purchasedTo ? `to ${formatPlainDate(f.purchasedTo)}` : ""}` : null,
    f.activeEmi ? (f.activeEmi === "yes" ? "with an active EMI" : "without an active EMI") : null,
    f.languages?.length ? f.languages.map((l) => LANGUAGES[l]).join(", ") : null,
  ].filter(Boolean);

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <PageHeader title={c.name} back={{ href: "/messages/offers", label: "Offers" }} description={`${c.templateName} · created by ${d.createdByName} · ${formatDateTime(c.createdAt)}`} />
      <ClearParam name="queued" />
      {sp.queued === "1" && (
        <Alert tone="success" title="Offer queued">
          Messages go out in order within the daily limit. Reminders are always sent first.
        </Alert>
      )}
      <div className="grid gap-3 sm:grid-cols-4">
        {[
          ["Recipients", c.recipientCount],
          ["Sent", count("sent") + count("delivered") + count("read")],
          ["Waiting", count("queued")],
          ["Failed or not sent", count("failed") + count("skipped")],
        ].map(([label, n]) => (
          <div key={label} className="rounded-xl border bg-card p-4">
            <p className="text-sm text-muted-foreground">{label}</p>
            <p className="text-2xl font-semibold text-primary">{Number(n).toLocaleString("en-IN")}</p>
          </div>
        ))}
      </div>
      <Card>
        <CardContent>
          <DefinitionList
            items={[
              ["Status", <Badge key="s" tone={OFFER_STATUS[c.status][1]}>{OFFER_STATUS[c.status][0]}</Badge>],
              ["Estimated cost", formatPaise(c.estCostPaise)],
              ["Delivered or read", (count("delivered") + count("read")).toLocaleString("en-IN")],
              ["Excluded", `${c.excludedCounts.notOptedIn ?? 0} not opted in, ${c.excludedCounts.optedOut ?? 0} opted out, ${c.excludedCounts.noName ?? 0} without a name, ${c.excludedCounts.noTemplate ?? 0} without a template in their language`],
              ["Selection", describeFilters.length ? describeFilters.join("; ") : "All customers who agreed to offers"],
              ["Finished", c.completedAt ? formatDateTime(c.completedAt) : c.cancelledAt ? `Cancelled ${formatDateTime(c.cancelledAt)}` : "Not yet"],
            ]}
          />
        </CardContent>
      </Card>
      <div className="flex flex-wrap gap-2">
        <Link href={`/messages?campaign=${c.id}`} className={buttonVariants({ variant: "outline" })}>
          See each message
        </Link>
        {(c.status === "queued" || c.status === "sending") && count("queued") > 0 && (
          <ActionButton action={cancelCampaignAction} hidden={{ campaignId: c.id }} confirm="Stop this offer? Messages already sent can't be recalled." variant="destructive">
            Stop sending
          </ActionButton>
        )}
      </div>
    </div>
  );
}
