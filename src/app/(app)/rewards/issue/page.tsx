import Link from "next/link";
import { EmptyState, PageHeader } from "@/components/page";
import { Alert } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { customerLabel } from "@/lib/customer-name";
import { formatPlainDate } from "@/lib/dates";
import { formatPaise } from "@/lib/money";
import { describeRewards } from "@/lib/slabs";
import { formatMobile } from "@/lib/phone";
import { getDb } from "@/server/db";
import { describePurchase, findPurchasesByBillOrImei } from "@/server/services/purchases";
import { voucherQuote } from "@/server/services/vouchers";
import { requirePermission } from "@/server/session";
import { IssueVoucherForm } from "../forms";

export const metadata = { title: "Issue VIP card" };

export default async function IssueVoucherPage({ searchParams }: PageProps<"/rewards/issue">) {
  await requirePermission("issueRedeemVouchers");
  const sp = await searchParams;
  const db = getDb();
  const purchaseId = typeof sp.purchaseId === "string" && /^\d+$/.test(sp.purchaseId) ? Number(sp.purchaseId) : null;
  const bill = typeof sp.bill === "string" ? sp.bill.trim() : "";
  const quote = purchaseId ? await voucherQuote(db, purchaseId) : null;
  const matches = !purchaseId && bill ? await findPurchasesByBillOrImei(db, bill) : [];

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="Issue VIP card" back={{ href: "/rewards", label: "Rewards" }} />
      {!quote ? (
        <div className="space-y-4">
          <form className="space-y-3 rounded-xl border bg-card p-4">
            <p className="text-sm text-muted-foreground">Find the bill the card is given with. You can also start from the purchase on the customer&apos;s page.</p>
            <div className="space-y-1.5">
              <Label htmlFor="bill">Bill number or IMEI</Label>
              <Input id="bill" name="bill" defaultValue={bill} autoFocus />
            </div>
            <Button type="submit">Find purchase</Button>
          </form>
          {bill && matches.length === 0 && <EmptyState title="No purchase found">Check the bill number, or add the purchase on the customer&apos;s page first.</EmptyState>}
          {matches.length > 0 && (
            <ul className="divide-y overflow-hidden rounded-xl border bg-card">
              {matches.map((m) => (
                <li key={m.id}>
                  <Link href={`/rewards/issue?purchaseId=${m.id}`} className="block px-4 py-3 text-sm hover:bg-muted/50">
                    <span className="font-medium">
                      Bill {m.billNo} · {describePurchase(m)}
                    </span>
                    <span className="block text-muted-foreground">
                      {customerLabel(m.customerName)} · {formatPlainDate(m.purchaseDate)} · {formatPaise(m.amountPaise)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <Card>
          <CardContent className="space-y-4">
            <div>
              <p className="font-medium">
                Bill {quote.purchase.billNo} · {describePurchase({ brandName: quote.brandName, model: quote.purchase.model, variant: quote.purchase.variant })}
              </p>
              <p className="text-sm text-muted-foreground">
                {customerLabel(quote.customer.name)} · {formatMobile(quote.customer.mobile)} · {formatPlainDate(quote.purchase.purchaseDate)} · {formatPaise(quote.purchase.amountPaise)}
              </p>
            </div>
            {quote.existingVoucher ? (
              <Alert tone="info" title="This bill already has a VIP card">
                <Link className="underline" href={`/rewards/${quote.existingVoucher.id}`}>
                  Open card {quote.existingVoucher.cardNo}
                </Link>
              </Alert>
            ) : quote.problem ? (
              <Alert tone="warning">{quote.problem}</Alert>
            ) : (
              <>
                <div className="rounded-lg bg-accent p-4 text-accent-foreground">
                  <p className="font-semibold">Reward on the customer&apos;s next phone</p>
                  <p className="text-sm">
                    {describeRewards(quote.slabs)} Valid for {quote.validityMonths} months, until {formatPlainDate(quote.expiresOn)}. Single use, not on this bill.
                  </p>
                </div>
                <IssueVoucherForm purchaseId={quote.purchase.id} />
              </>
            )}
            <Link href={`/customers/${quote.customer.id}#purchase-${quote.purchase.id}`} className={buttonVariants({ variant: "ghost" })}>
              Back to {quote.customer.name ?? "the customer"}
            </Link>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
