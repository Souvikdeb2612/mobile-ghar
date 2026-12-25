import { desc, eq } from "drizzle-orm";
import Link from "next/link";
import { EmptyState, PageHeader } from "@/components/page";
import { VoucherStatus } from "@/components/status";
import { Alert } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { customerLabel } from "@/lib/customer-name";
import { formatPlainDate, istDateOf, todayIST } from "@/lib/dates";
import { formatPaise, paiseToInput, parseRupeesToPaise } from "@/lib/money";
import { formatMobile } from "@/lib/phone";
import { redeemPriceProblem, redeemProblem, redeemReward } from "@/lib/vouchers";
import { getDb } from "@/server/db";
import { brands, purchases } from "@/server/db/schema";
import { describePurchase, findPurchasesByBillOrImei } from "@/server/services/purchases";
import { activeSlabs, findVouchersByCard } from "@/server/services/vouchers";
import { getSetting } from "@/server/settings";
import { requirePermission } from "@/server/session";
import { RedeemVoucherForm } from "../forms";

export const metadata = { title: "Redeem voucher" };

export default async function RedeemPage({ searchParams }: PageProps<"/rewards/redeem">) {
  await requirePermission("issueRedeemVouchers");
  const sp = await searchParams;
  const card = typeof sp.card === "string" ? sp.card.trim() : "";
  const bill = typeof sp.bill === "string" ? sp.bill.trim() : "";
  const priceText = typeof sp.price === "string" ? sp.price.trim() : "";
  const pricePaise = priceText ? parseRupeesToPaise(priceText) : null;
  const db = getDb();
  const today = todayIST();
  const found = card ? await findVouchersByCard(db, card) : [];
  const live = found.find((f) => f.voucher.status !== "cancelled") ?? found[0];
  const rewards = await getSetting(db, "rewards");

  const usable = live?.voucher.status === "active" && live.voucher.expiresOn >= today;
  // A voucher issued with an amount (before 25 December 2026) doesn't need the new phone's price.
  const needsPrice = live?.voucher.amountPaise === null;
  const reward = live && usable && (!needsPrice || pricePaise !== null) ? redeemReward(live.voucher.amountPaise, pricePaise, await activeSlabs(db)) : null;
  const rewardPaise = reward?.rewardPaise ?? null;

  let candidates: Array<{ id: number; label: string; problem: string | null }> = [];
  if (live && usable && rewardPaise !== null) {
    const v = live.voucher;
    const voucherForCheck = { status: v.status, expiresOn: v.expiresOn, issuedOn: istDateOf(v.issuedAt), issuePurchaseId: v.issuePurchaseId, issueBillNo: v.issueBillNo };
    const own = await db
      .select({ id: purchases.id, billNo: purchases.billNo, purchaseDate: purchases.purchaseDate, model: purchases.model, variant: purchases.variant, amountPaise: purchases.amountPaise, isPhone: purchases.isPhone, archivedAt: purchases.archivedAt, brandName: brands.name })
      .from(purchases)
      .leftJoin(brands, eq(brands.id, purchases.brandId))
      .where(eq(purchases.customerId, v.customerId))
      .orderBy(desc(purchases.purchaseDate))
      .limit(10);
    const searched = bill ? await findPurchasesByBillOrImei(db, bill) : [];
    const all = [...searched, ...own.filter((o) => !searched.some((s) => s.id === o.id))];
    candidates = all
      .map((p) => ({
        id: p.id,
        label: `Bill ${p.billNo} · ${describePurchase(p)} · ${formatPlainDate(p.purchaseDate)} · ${formatPaise(p.amountPaise)}${"customerName" in p ? ` · ${customerLabel(p.customerName as string | null)}` : ""}`,
        problem:
          redeemProblem(voucherForCheck, { id: p.id, billNo: p.billNo, purchaseDate: p.purchaseDate, isPhone: p.isPhone, archived: Boolean(p.archivedAt) }, today, rewards.redeemOn) ??
          (needsPrice && pricePaise !== null ? redeemPriceProblem(pricePaise, rewardPaise, p.amountPaise) : null),
      }))
      .sort((a, b) => Number(Boolean(a.problem)) - Number(Boolean(b.problem)));
  }

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="Redeem voucher" back={{ href: "/rewards", label: "Rewards" }} />
      <form className="mb-4 space-y-3 rounded-xl border bg-card p-4">
        <div className="space-y-1.5">
          <Label htmlFor="card">Card number</Label>
          <Input id="card" name="card" defaultValue={card} autoCapitalize="characters" autoComplete="off" autoFocus={!card} />
        </div>
        <Button type="submit">Look up voucher</Button>
      </form>

      {card && !live && <EmptyState title="No voucher has this card number">Check the number on the card. Cancelled vouchers can&apos;t be used.</EmptyState>}

      {live && (
        <Card>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                {live.voucher.amountPaise !== null && <p className="text-3xl font-semibold text-primary">{formatPaise(live.voucher.amountPaise)}</p>}
                <p className={live.voucher.amountPaise === null ? "font-medium" : "text-sm text-muted-foreground"}>
                  Card {live.voucher.cardNo} · {customerLabel(live.customerName)} · {formatMobile(live.customerMobile)}
                </p>
                <p className="text-sm text-muted-foreground">
                  From bill {live.voucher.issueBillNo} · valid until {formatPlainDate(live.voucher.expiresOn)}
                </p>
              </div>
              <VoucherStatus status={live.voucher.status === "active" && live.voucher.expiresOn < today ? "expired" : live.voucher.status} />
            </div>

            {live.voucher.status === "redeemed" && <Alert tone="danger">This voucher was already used{live.redeemedBillNo ? ` on bill ${live.redeemedBillNo}` : ""}.</Alert>}
            {live.voucher.status === "cancelled" && <Alert tone="danger">This voucher was cancelled.</Alert>}
            {(live.voucher.status === "expired" || (live.voucher.status === "active" && live.voucher.expiresOn < today)) && (
              <Alert tone="danger">This voucher expired after {formatPlainDate(live.voucher.expiresOn)}.</Alert>
            )}

            {usable && needsPrice && (
              <form className="space-y-3">
                <input type="hidden" name="card" value={card} />
                {bill && <input type="hidden" name="bill" value={bill} />}
                <div className="flex flex-wrap items-end gap-2">
                  <div className="min-w-48 flex-1 space-y-1.5">
                    <Label htmlFor="price">New phone&apos;s price before the reward (₹)</Label>
                    <Input id="price" name="price" defaultValue={priceText} inputMode="decimal" autoComplete="off" autoFocus={!priceText} />
                  </div>
                  <Button type="submit" variant={rewardPaise === null ? "default" : "outline"}>
                    Work out reward
                  </Button>
                </div>
              </form>
            )}
            {usable && priceText && pricePaise === null && <Alert tone="danger">Enter the price in rupees, for example 24999.</Alert>}
            {usable && reward?.problem && <Alert tone="warning">{reward.problem}</Alert>}
            {usable && needsPrice && rewardPaise !== null && (
              <div className="rounded-lg bg-accent p-4 text-accent-foreground">
                <p className="text-3xl font-semibold">{formatPaise(rewardPaise)} off</p>
                <p className="text-sm">
                  On a {formatPaise(pricePaise)} phone. The customer pays {formatPaise(pricePaise! - rewardPaise)}. Make the bill, then choose it here to mark the card used.
                </p>
              </div>
            )}

            {usable && rewardPaise !== null && (
              <>
                <form className="flex flex-wrap items-end gap-2">
                  <input type="hidden" name="card" value={card} />
                  {needsPrice && <input type="hidden" name="price" value={priceText} />}
                  <div className="min-w-48 flex-1 space-y-1.5">
                    <Label htmlFor="bill">Find the new bill (bill number or IMEI)</Label>
                    <Input id="bill" name="bill" defaultValue={bill} />
                  </div>
                  <Button type="submit" variant="outline">
                    Find
                  </Button>
                </form>
                {candidates.some((c) => !c.problem) ? (
                  <RedeemVoucherForm cardNo={live.voucher.cardNo} price={needsPrice ? paiseToInput(pricePaise) : null} rewardLabel={formatPaise(rewardPaise)} purchases={candidates} />
                ) : (
                  <>
                    {candidates.length > 0 && (
                      <ul className="divide-y rounded-lg border text-sm" aria-label="Bills this voucher can't be used on">
                        {candidates.map((c) => (
                          <li key={c.id} className="px-3 py-2">
                            {c.label}
                            <span className="block text-xs text-destructive">{c.problem}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    <Alert tone="info" title="The new bill isn't here yet">
                      A bill made in Tally shows up a few minutes after it&apos;s saved, if this shop&apos;s Tally is connected. Reload this page to check, or{" "}
                      <Link
                        href={`/customers/${live.voucher.customerId}/purchases/new?${new URLSearchParams({ redeemCard: live.voucher.cardNo, ...(needsPrice ? { redeemPrice: priceText } : {}) })}`}
                        className="underline"
                      >
                        add the purchase for {live.customerName ?? "this customer"}
                      </Link>
                      .
                    </Alert>
                  </>
                )}
              </>
            )}
            <Link href={`/rewards/${live.voucher.id}`} className={buttonVariants({ variant: "ghost" })}>
              Voucher details
            </Link>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
