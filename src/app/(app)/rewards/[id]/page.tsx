import Link from "next/link";
import { ClearParam } from "@/components/clear-param";
import { notFound } from "next/navigation";
import { DefinitionList, PageHeader } from "@/components/page";
import { VoucherStatus } from "@/components/status";
import { Alert } from "@/components/ui/alert";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { customerLabel } from "@/lib/customer-name";
import { formatDateTime, formatPlainDate, istDateOf, todayIST } from "@/lib/dates";
import { formatPaise } from "@/lib/money";
import { can } from "@/lib/permissions";
import { formatMobile } from "@/lib/phone";
import { effectiveVoucherStatus, rewardAlreadyOff } from "@/lib/vouchers";
import { getDb } from "@/server/db";
import { getVoucherDetail } from "@/server/services/vouchers";
import { requirePermission } from "@/server/session";
import { CancelVoucherForm } from "../forms";

export const metadata = { title: "Voucher" };

export default async function VoucherPage({ params, searchParams }: PageProps<"/rewards/[id]">) {
  const user = await requirePermission("view");
  const { id } = await params;
  const sp = await searchParams;
  const d = /^\d+$/.test(id) ? await getVoucherDetail(getDb(), Number(id)) : null;
  if (!d) notFound();
  const v = d.voucher;
  const status = effectiveVoucherStatus(v, todayIST());
  // Imported from the shop's VIP card sheet, which has dates but no times or names.
  const issuedAt = v.issuedBy ? formatDateTime(v.issuedAt) : formatPlainDate(istDateOf(v.issuedAt));
  const usedAt = v.redeemedAt && (v.redeemedBy ? formatDateTime(v.redeemedAt) : formatPlainDate(istDateOf(v.redeemedAt)));
  const alreadyOff = v.amountPaise !== null && d.redeemedBillAmountPaise !== null ? rewardAlreadyOff(v.redeemPricePaise, v.amountPaise, d.redeemedBillAmountPaise) : null;

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <PageHeader title={`Voucher ${v.cardNo}`} back={{ href: "/rewards", label: "Rewards" }} description={<VoucherStatus status={status} />} />
      <ClearParam name="done" />
      {sp.done === "issued" && <Alert tone="success" title="VIP card issued">Give card {v.cardNo} to the customer. It is valid until {formatPlainDate(v.expiresOn)}.</Alert>}
      {sp.done === "redeemed" && (
        <Alert tone="success" title="Voucher redeemed">
          {alreadyOff
            ? `Bill ${d.redeemedBillNo} already has the ${formatPaise(v.amountPaise)} reward taken off.`
            : `Take ${formatPaise(v.amountPaise)} off bill ${d.redeemedBillNo}${alreadyOff === null && v.redeemPricePaise !== null ? ", unless the bill already has it taken off" : ""}.`}
        </Alert>
      )}
      <Card>
        <CardContent className="space-y-4">
          {v.amountPaise !== null ? (
            <p className="text-4xl font-semibold text-primary">{formatPaise(v.amountPaise)}</p>
          ) : (
            status === "active" && <p className="text-muted-foreground">The reward is set by the price of the customer&apos;s next phone.</p>
          )}
          <DefinitionList
            items={[
              ["Customer", <Link key="c" href={`/customers/${v.customerId}`} className="underline">{customerLabel(d.customerName)} · {formatMobile(d.customerMobile)}</Link>],
              ["Given with bill", `${v.issueBillNo} (${formatPaise(d.issuePurchaseAmountPaise)})`],
              ["Issued", `${issuedAt}${d.issuedByName ? ` by ${d.issuedByName}` : ""}`],
              ["Valid until", formatPlainDate(v.expiresOn)],
              ...(v.redeemPricePaise !== null ? ([["New phone's price", `${formatPaise(v.redeemPricePaise)} before the reward`]] as Array<[string, string]>) : []),
              ...(usedAt ? ([["Used", `${usedAt} on bill ${d.redeemedBillNo}${d.redeemedByName ? ` by ${d.redeemedByName}` : ""}`]] as Array<[string, string]>) : []),
              ...(v.cancelledAt ? ([["Cancelled", `${formatDateTime(v.cancelledAt)}${d.cancelledByName ? ` by ${d.cancelledByName}` : ""}: ${v.cancelledReason}`]] as Array<[string, string]>) : []),
            ]}
          />
          {status === "active" && (
            <Link href={`/rewards/redeem?card=${encodeURIComponent(v.cardNo)}`} className={buttonVariants()}>
              Redeem this voucher
            </Link>
          )}
        </CardContent>
      </Card>
      {can(user.role, "cancelVouchers") && (v.status === "active" || v.status === "expired") && (
        <Card>
          <CardHeader>
            <CardTitle>Cancel voucher (admin)</CardTitle>
          </CardHeader>
          <CardContent>
            <CancelVoucherForm voucherId={v.id} />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
